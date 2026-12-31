import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListingCard } from './components/ListingCard';
import { ListingMedia } from './components/ListingMedia';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PromoCarousel } from './components/PromoCarousel';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  CATEGORIES,
  CATEGORY_EMOJIS,
  ITEM_CATEGORIES,
  formatBirr,
} from './data';
import {
  approveListingInFirestore,
  createListingInFirestore,
  createOrderInFirestore,
  createWishInFirestore,
  deleteListingInFirestore,
  fetchBrokerQueue,
  fetchBrokerStatus,
  fetchBuyerOrders,
  fetchBuyerWishes,
  fetchListings,
  getAmharicFirestoreError,
  isAlreadyConfiguredError,
  isBrokerNotFoundError,
  isInvalidPasscodeError,
  isListingNotApprovedError,
  markListingSoldInFirestore,
  matchWishInFirestore,
  setupBrokerAccount,
  verifyBrokerPasscode,
  verifyOrderInFirestore,
} from './lib/firestore-service';
import type {
  AgentSubTab,
  BottomTab,
  BrokerListing,
  BuyerWish,
  Category,
  ItemCategory,
  Listing,
  Order,
  Role,
  ToastState,
} from './types';

export default function App() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [listingsLoading, setListingsLoading] = useState(true);
  const [listingsError, setListingsError] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [buyerWishes, setBuyerWishes] = useState<BuyerWish[]>([]);

  // Broker queue loaded from Firebase Firestore only when unlocked with verified passcode
  const [agentOrders, setAgentOrders] = useState<Order[]>([]);
  const [agentWishes, setAgentWishes] = useState<BuyerWish[]>([]);
  const [agentListings, setAgentListings] = useState<BrokerListing[]>([]);
  const [busyListingDocId, setBusyListingDocId] = useState<string | null>(null);

  // In-app delete confirmation modal (shared by seller & broker)
  const [pendingDeleteListing, setPendingDeleteListing] = useState<{
    item: Listing;
    actor: 'seller' | 'agent';
  } | null>(null);
  const [isDeletingListing, setIsDeletingListing] = useState(false);

  const [currentRole, setCurrentRole] = useState<Role>('buyer');
  const [currentBottomTab, setCurrentBottomTab] = useState<BottomTab>('market');
  const [currentCategory, setCurrentCategory] = useState<Category>('ሁሉም');
  const [currentAgentSubTab, setCurrentAgentSubTab] = useState<AgentSubTab>('listings');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Modal 0: Item Detail Drawer
  const [activeDetailItem, setActiveDetailItem] = useState<Listing | null>(null);
  const [askAgentOpen, setAskAgentOpen] = useState(false);
  const [agentQuickQuestion, setAgentQuickQuestion] = useState('');
  const quickQuestionInputRef = useRef<HTMLInputElement | null>(null);

  // Modal 1: Direct Buy Request Modal
  const [selectedItemForOrder, setSelectedItemForOrder] = useState<Listing | null>(null);
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [buyerNote, setBuyerNote] = useState('');

  // Modal 2: Clean Buyer Wishlist Modal ("ፍላጎት ማስቀመጫ")
  const [wishlistModalOpen, setWishlistModalOpen] = useState(false);
  const [wishCategory, setWishCategory] = useState<ItemCategory>('ቤት/መሬት');
  const [wishDescription, setWishDescription] = useState('');
  const [wishBudget, setWishBudget] = useState('');
  const [wishNote, setWishNote] = useState('');

  // Seller form state
  const [itemCategory, setItemCategory] = useState<ItemCategory>('ቤት/መሬት');
  const [itemPrice, setItemPrice] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [itemLocation, setItemLocation] = useState<string>('');
  const [sellerPhone, setSellerPhone] = useState('');
  const [itemDesc, setItemDesc] = useState('');

  // Toast notification state
  const [toast, setToast] = useState<ToastState>({
    visible: false,
    message: 'መልዕክት',
    isGold: false,
  });
  const toastTimerRef = useRef<number | null>(null);

  // Broker-only access state (locked by default; passcode hashed & verified against Firestore)
  const [agentConfigured, setAgentConfigured] = useState<boolean>(false);
  const [agentLabel, setAgentLabel] = useState<string | null>(null);
  const [isAgentUnlocked, setIsAgentUnlocked] = useState(false);
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [agentInputLabel, setAgentInputLabel] = useState('AW-04');
  const [agentInputCode, setAgentInputCode] = useState('');
  const [agentInputConfirmCode, setAgentInputConfirmCode] = useState('');
  const [agentAuthError, setAgentAuthError] = useState('');
  const [isAgentSubmitting, setIsAgentSubmitting] = useState(false);
  const [showAgentCode, setShowAgentCode] = useState(false);

  const loadListings = useCallback(async () => {
    setListingsLoading(true);
    setListingsError(false);
    try {
      const rows = await fetchListings();
      setListings(rows);
    } catch (error) {
      console.error('Error loading listings:', error);
      setListingsError(true);
    } finally {
      setListingsLoading(false);
    }
  }, []);

  const loadUserData = useCallback(async () => {
    const [ordersResult, wishesResult, statusResult] = await Promise.allSettled([
      fetchBuyerOrders(),
      fetchBuyerWishes(),
      fetchBrokerStatus(),
    ]);
    if (ordersResult.status === 'fulfilled') {
      setOrders(ordersResult.value);
    }
    if (wishesResult.status === 'fulfilled') {
      setBuyerWishes(wishesResult.value);
    }
    if (statusResult.status === 'fulfilled') {
      setAgentConfigured(statusResult.value.configured);
      setAgentLabel(statusResult.value.label);
    }
  }, []);

  useEffect(() => {
    void loadListings();
    void loadUserData();
  }, [loadListings, loadUserData]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (askAgentOpen) {
      quickQuestionInputRef.current?.focus();
    }
  }, [askAgentOpen]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  function showToast(message: string, isGold = false) {
    setToast({ visible: true, message, isGold });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => ({ ...prev, visible: false }));
    }, 3200);
  }

  const filteredListings = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return listings.filter((item) => {
      const matchesCat = currentCategory === 'ሁሉም' || item.category === currentCategory;
      const matchesSearch =
        item.title.toLowerCase().includes(query) ||
        item.location.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query);
      return matchesCat && matchesSearch;
    });
  }, [listings, currentCategory, searchQuery]);

  const userListings = useMemo(
    () => listings.filter((item) => item.isUserPosted),
    [listings],
  );

  const totalBadgeCount = orders.length + buyerWishes.length;

  const totalCommission = useMemo(() => {
    const dealsCommission = agentOrders
      .filter((o) => o.status === 'verified')
      .reduce((sum, o) => sum + o.commission, 0);
    const wishesCommission = agentWishes
      .filter((w) => w.status === 'matched')
      .reduce((sum, w) => sum + Math.round(w.budget * 0.02), 0);
    return dealsCommission + wishesCommission;
  }, [agentOrders, agentWishes]);

  const pendingListingsCount = useMemo(
    () => agentListings.filter((l) => l.approvalStatus === 'pending').length,
    [agentListings],
  );

  const pendingTotal = useMemo(
    () =>
      pendingListingsCount +
      agentOrders.filter((o) => o.status === 'pending').length +
      agentWishes.filter((w) => w.status === 'pending').length,
    [pendingListingsCount, agentOrders, agentWishes],
  );

  const findBrokerListingForOrder = useCallback(
    (ord: Order): BrokerListing | undefined => {
      if (ord.listingDocId) {
        const byDoc = agentListings.find((l) => l.docId === ord.listingDocId);
        if (byDoc) return byDoc;
      }
      return agentListings.find((l) => l.id === ord.itemId);
    },
    [agentListings],
  );

  // Item Detail Modal handlers
  function openDetailModal(item: Listing) {
    setActiveDetailItem(item);
    setAskAgentOpen(false);
    setAgentQuickQuestion('');
  }

  function closeDetailModal() {
    setActiveDetailItem(null);
    setAskAgentOpen(false);
    setAgentQuickQuestion('');
  }

  function handleCardKeyDown(e: KeyboardEvent<HTMLElement>, item: Listing) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openDetailModal(item);
    }
  }

  async function submitQuickAgentQuestion() {
    if (!activeDetailItem) return;
    const question = agentQuickQuestion.trim();
    if (!question) {
      showToast('እባክዎ መጀመሪያ ጥያቄዎን ይጻፉ!');
      return;
    }

    const phone = buyerPhone.trim() || 'በስልክ ያግኙኝ';
    try {
      const created = await createOrderInFirestore({
        item: activeDetailItem,
        kind: 'inquiry',
        buyerName: buyerName.trim() || 'ገዢ',
        buyerPhone: phone,
        note: `ጥያቄ ለደላላ፦ ${question}`,
      });
      setOrders((prev) => [created, ...prev]);
      closeDetailModal();
      showToast('ጥያቄዎ ለተረጋገጠ ደላላ ተልኳል!', true);
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ጥያቄዎን መላክ አልተቻለም። እባክዎ እንደገና ይሞክሩ።'));
    }
  }

  // Direct Buy Order Modal handlers
  function openOrderModal(item: Listing) {
    if (item.approvalStatus === 'pending') {
      showToast('ይህ ዕቃ የደላላ ማረጋገጫ ሳያገኝ የግዢ ጥያቄ መላክ አይቻልም።');
      return;
    }
    setSelectedItemForOrder(item);
  }

  function closeOrderModal() {
    setSelectedItemForOrder(null);
  }

  async function submitBuyerOrder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedItemForOrder) return;
    if (selectedItemForOrder.approvalStatus === 'pending') {
      showToast('ይህ ዕቃ የደላላ ማረጋገጫ ሳያገኝ የግዢ ጥያቄ መላክ አይቻልም።');
      setSelectedItemForOrder(null);
      return;
    }

    const cleanName = buyerName.trim() || 'ገዢ';
    const cleanPhone = buyerPhone.trim();
    const cleanNote = buyerNote.trim() || 'በአካል ለማየት እና ለመደራደር ዝግጁ ነኝ';

    try {
      const created = await createOrderInFirestore({
        item: selectedItemForOrder,
        kind: 'order',
        buyerName: cleanName,
        buyerPhone: cleanPhone,
        note: cleanNote,
      });
      setOrders((prev) => [created, ...prev]);
      setSelectedItemForOrder(null);
      setBuyerNote('');
      showToast('የግዢ ጥያቄዎ ለደላላው ተልኳል!');
      setCurrentBottomTab('orders');
    } catch (error) {
      if (isListingNotApprovedError(error)) {
        showToast('ይህ ዕቃ የደላላ ማረጋገጫ ሳያገኝ የግዢ ጥያቄ መላክ አይቻልም።');
        setSelectedItemForOrder(null);
        return;
      }
      showToast(getAmharicFirestoreError(error, 'የግዢ ጥያቄዎን መላክ አልተቻለም። እባክዎ እንደገና ይሞክሩ።'));
    }
  }

  // Clean Wishlist Modal handlers
  function openWishlistModal(prefillText = '') {
    setWishDescription(prefillText);
    if (currentCategory !== 'ሁሉም') {
      setWishCategory(currentCategory);
    }
    setWishlistModalOpen(true);
  }

  function closeWishlistModal() {
    setWishlistModalOpen(false);
  }

  async function submitBuyerWish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsedBudget = parseInt(wishBudget, 10);
    if (!wishDescription.trim() || Number.isNaN(parsedBudget) || parsedBudget < 1) return;

    try {
      const created = await createWishInFirestore({
        category: wishCategory,
        description: wishDescription.trim(),
        budget: parsedBudget,
        note: wishNote.trim(),
        buyerName: buyerName.trim() || 'ገዢ',
        buyerPhone: buyerPhone.trim() || 'በስልክ ያግኙኝ',
      });
      setBuyerWishes((prev) => [created, ...prev]);
      setWishlistModalOpen(false);
      setWishDescription('');
      setWishBudget('');
      setWishNote('');
      showToast('ፍላጎትዎ ተመዝግቧል! ደላሎች አፈላልገው ያሳውቁዎታል።', true);
      setCurrentBottomTab('orders');
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ፍላጎትዎን ማስቀመጥ አልተቻለም። እባክዎ እንደገና ይሞክሩ።'));
    }
  }

  // Seller handler
  async function handlePostItem(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsedPrice = parseInt(itemPrice, 10);
    if (!itemTitle.trim() || Number.isNaN(parsedPrice) || parsedPrice < 1) return;

    try {
      const created = await createListingInFirestore({
        category: itemCategory,
        price: parsedPrice,
        title: itemTitle.trim(),
        location: itemLocation.trim(),
        sellerPhone: sellerPhone.trim(),
        description: itemDesc.trim(),
      });
      setListings((prev) => [created, ...prev]);
      if (created.docId && isAgentUnlocked) {
        setAgentListings((prev) => [
          { ...created, docId: created.docId!, sellerPhone: sellerPhone.trim() },
          ...prev,
        ]);
      }
      setItemCategory('ቤት/መሬት');
      setItemPrice('');
      setItemTitle('');
      setItemLocation('');
      setSellerPhone('');
      setItemDesc('');
      showToast('ዕቃዎ ለደላላ ማረጋገጫ ተልኳል! ከተረጋገጠ በኋላ ለግዢ ይከፈታል።', true);
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ዕቃዎን መለጠፍ አልተቻለም። እባክዎ እንደገና ይሞክሩ።'));
    }
  }

  async function loadAgentQueue() {
    try {
      const data = await fetchBrokerQueue();
      setAgentOrders(data.orders);
      setAgentWishes(data.wishes);
      setAgentListings(data.listings);
    } catch (error) {
      console.error('Error loading broker queue:', error);
      showToast(getAmharicFirestoreError(error, 'የደላላ መረጃዎችን ማምጣት አልተቻለም።'));
    }
  }

  // Broker handlers
  async function approveListingByAgent(docId: string) {
    if (!isAgentUnlocked) return;
    setBusyListingDocId(docId);
    try {
      await approveListingInFirestore(docId);
      setAgentListings((prev) =>
        prev.map((item) => (item.docId === docId ? { ...item, approvalStatus: 'approved' } : item)),
      );
      setListings((prev) =>
        prev.map((item) => (item.docId === docId ? { ...item, approvalStatus: 'approved' } : item)),
      );
      setActiveDetailItem((prev) =>
        prev && prev.docId === docId ? { ...prev, approvalStatus: 'approved' } : prev,
      );
      showToast('ልጥፉ ተረጋግጧል! አሁን የግዢ ጥያቄ መላክ ይቻላል።', true);
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ልጥፉን ማረጋገጥ አልተቻለም።'));
    } finally {
      setBusyListingDocId(null);
    }
  }

  function requestDeleteListing(item: Listing, actor: 'seller' | 'agent') {
    if (!item.docId) {
      showToast('ይህ የማሳያ ዕቃ ስለሆነ መሰረዝ አይቻልም።');
      return;
    }
    setPendingDeleteListing({ item, actor });
  }

  async function confirmDeleteListing() {
    const targetDocId = pendingDeleteListing?.item.docId;
    if (!pendingDeleteListing || !targetDocId) {
      setPendingDeleteListing(null);
      return;
    }
    const { actor } = pendingDeleteListing;
    setIsDeletingListing(true);
    try {
      await deleteListingInFirestore(targetDocId);
      setListings((prev) => prev.filter((l) => l.docId !== targetDocId));
      setAgentListings((prev) => prev.filter((l) => l.docId !== targetDocId));
      setActiveDetailItem((prev) => (prev && prev.docId === targetDocId ? null : prev));
      setPendingDeleteListing(null);
      showToast(
        actor === 'agent' ? 'ልጥፉ ከገበያው ላይ ወርዷል።' : 'ልጥፍዎ በተሳካ ሁኔታ ተሰርዟል።',
      );
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ልጥፉን መሰረዝ አልተቻለም። እባክዎ እንደገና ይሞክሩ።'));
    } finally {
      setIsDeletingListing(false);
    }
  }

  async function approveDealByAgent(orderId: string) {
    if (!isAgentUnlocked) return;
    const targetOrder = agentOrders.find((o) => o.orderId === orderId);
    try {
      await verifyOrderInFirestore(orderId);
      setAgentOrders((prev) =>
        prev.map((order) => (order.orderId === orderId ? { ...order, status: 'verified' } : order)),
      );
      setOrders((prev) =>
        prev.map((order) => (order.orderId === orderId ? { ...order, status: 'verified' } : order)),
      );

      // Automatically remove the sold listing from the marketplace feed
      if (targetOrder) {
        let removedDocId: string | null = null;
        try {
          removedDocId = await markListingSoldInFirestore(
            targetOrder.listingDocId,
            targetOrder.itemId,
          );
        } catch (soldError) {
          console.warn('Could not mark listing as sold:', soldError);
        }
        setListings((prev) =>
          prev.filter((item) => {
            if (removedDocId && item.docId === removedDocId) return false;
            if (targetOrder.listingDocId && item.docId === targetOrder.listingDocId) return false;
            return item.id !== targetOrder.itemId;
          }),
        );
        setAgentListings((prev) =>
          prev.filter((item) => {
            if (removedDocId && item.docId === removedDocId) return false;
            if (targetOrder.listingDocId && item.docId === targetOrder.listingDocId) return false;
            return item.id !== targetOrder.itemId;
          }),
        );
        setActiveDetailItem((prev) => {
          if (!prev) return null;
          if (removedDocId && prev.docId === removedDocId) return null;
          if (targetOrder.listingDocId && prev.docId === targetOrder.listingDocId) return null;
          return prev.id === targetOrder.itemId ? null : prev;
        });
      }

      showToast(`ግብይት #${orderId} ተረጋግጧል! ዕቃው ከገበያው አውቶማቲካሊ ወርዷል።`, true);
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ትዕዛዙን ማረጋገጥ አልተቻለም።'));
    }
  }

  async function matchWishByAgent(wishId: string) {
    if (!isAgentUnlocked) return;
    try {
      const reply = await matchWishInFirestore(wishId);
      setAgentWishes((prev) =>
        prev.map((wish) =>
          wish.wishId === wishId ? { ...wish, status: 'matched', agentReply: reply } : wish,
        ),
      );
      setBuyerWishes((prev) =>
        prev.map((wish) =>
          wish.wishId === wishId ? { ...wish, status: 'matched', agentReply: reply } : wish,
        ),
      );
      showToast(`ለፍላጎት #${wishId} ምላሽ ተልኳል! ገዢው እንዲያውቀው ተደርጓል።`, true);
    } catch (error) {
      showToast(getAmharicFirestoreError(error, 'ምላሽ መላክ አልተቻለም።'));
    }
  }

  function openAgentAccessModal() {
    setAgentAuthError('');
    setAgentInputCode('');
    setAgentInputConfirmCode('');
    setShowAgentCode(false);
    if (agentLabel) {
      setAgentInputLabel(agentLabel);
    }
    setAgentModalOpen(true);
    void fetchBrokerStatus()
      .then((status) => {
        setAgentConfigured(status.configured);
        setAgentLabel(status.label);
        if (status.label) {
          setAgentInputLabel(status.label);
        }
      })
      .catch(() => {
        // Keep current modal state if status refresh fails offline
      });
  }

  function closeAgentAccessModal() {
    setAgentModalOpen(false);
    setAgentAuthError('');
    setAgentInputCode('');
    setAgentInputConfirmCode('');
    setShowAgentCode(false);
  }

  function lockAgentPortal() {
    setIsAgentUnlocked(false);
    setAgentOrders([]);
    setAgentWishes([]);
    setAgentListings([]);
    setCurrentRole('buyer');
    showToast('የደላላ ክፍል ተዘግቷል');
  }

  async function handleAgentAuthSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAgentAuthError('');

    const trimmedCode = agentInputCode.trim();
    if (trimmedCode.length < 4) {
      setAgentAuthError('የሚስጥር ኮዱ ቢያንስ 4 ቁጥር ወይም ፊደል መሆን አለበት።');
      return;
    }

    setIsAgentSubmitting(true);
    try {
      if (!agentConfigured) {
        if (trimmedCode !== agentInputConfirmCode.trim()) {
          setAgentAuthError('ሁለቱ የሚስጥር ኮዶች አይመሳሰሉም።');
          return;
        }
        const cleanLabel = agentInputLabel.trim().replace(/^#/, '') || 'AW-04';
        const created = await setupBrokerAccount({
          label: cleanLabel,
          passcode: trimmedCode,
        });
        setAgentConfigured(true);
        setAgentLabel(created.label);
        setIsAgentUnlocked(true);
        setCurrentRole('agent');
        closeAgentAccessModal();
        await loadAgentQueue();
        showToast('የደላላ ኮድዎ ተቀምጧል! ወደ ደላላ ክፍል ገብተዋል።', true);
      } else {
        const verified = await verifyBrokerPasscode(trimmedCode);
        setAgentLabel(verified.label);
        setIsAgentUnlocked(true);
        setCurrentRole('agent');
        closeAgentAccessModal();
        await loadAgentQueue();
        showToast('ወደ ደላላ ክፍል በተሳካ ሁኔታ ገብተዋል!', true);
      }
    } catch (error) {
      if (isAlreadyConfiguredError(error)) {
        setAgentConfigured(true);
        setAgentInputConfirmCode('');
        setAgentAuthError('የደላላ መለያ ከዚህ በፊት ተፈጥሯል። እባክዎ የሚስጥር ኮድዎን ያስገቡና ይግቡ።');
        return;
      }
      if (isBrokerNotFoundError(error)) {
        setAgentConfigured(false);
        setAgentAuthError('በዚህ መሳሪያ ላይ የደላላ መለያ አልተገኘም። እባክዎ አዲስ ይፍጠሩ።');
        return;
      }
      if (isInvalidPasscodeError(error)) {
        setAgentAuthError('ያስገቡት የሚስጥር ኮድ ትክክል አይደለም።');
        return;
      }
      setAgentAuthError(
        getAmharicFirestoreError(
          error,
          'የደላላ መለያውን ማስቀመጥ አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።',
        ),
      );
    } finally {
      setIsAgentSubmitting(false);
    }
  }

  return (
    <div className="font-sans antialiased min-h-dvh">
      {/* Responsive Luxury App Container (thumb-friendly on mobile, full boutique grid on desktop) */}
      <div className="w-full max-w-lg sm:max-w-3xl lg:max-w-5xl mx-auto flex flex-col relative">
        {/* LUXURY DEEP-EMERALD & CHAMPAGNE GOLD HEADER */}
        <header className="sticky top-0 z-30 luxury-header rounded-b-[26px] px-3.5 sm:px-6 pt-3 pb-2.5 mx-1.5 sm:mx-4 mt-1.5 sm:mt-3">
          <div className="flex items-center justify-between gap-2 sm:gap-3">
            {/* Brand Lockup */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              <div className="relative w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-b from-[#FCE380] via-[#F2C94C] to-[#E3AC28] ring-1 ring-[#FFF2B8]/70 shadow-[0_4px_14px_rgba(0,0,0,0.3)] overflow-hidden shrink-0">
                <img
                  src="/assets/aistudio/Gemini_Generated_Image_8ae2bea3b36cf79a_c7e83c00.jpeg"
                  alt="ዴላ ኦንላይን ገበያ ሎጎ"
                  className="aw-logo-mark-img"
                />
              </div>
              <div className="min-w-0 flex flex-col justify-center">
                <h1 className="aw-brand-title aw-brand-shadow text-[15.5px] sm:text-[20.5px] truncate whitespace-nowrap">
                  <span className="aw-brand-gold">ዴላ</span>{' '}
                  <span className="aw-brand-ivory font-bold">ኦንላይን ገበያ</span>
                </h1>
                <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                  <span
                    className="h-[1.5px] w-3.5 sm:w-5 rounded-full bg-gradient-to-r from-[#FCE380] to-[#C89D3C]/30 shrink-0"
                    aria-hidden="true"
                  />
                  <p className="aw-brand-subtitle text-[9px] sm:text-[10.5px] truncate leading-none whitespace-nowrap">
                    Dela Online Market
                  </p>
                </div>
              </div>
            </div>

            {/* Header Utility Actions (Install, Agent Lock) */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={isAgentUnlocked ? lockAgentPortal : openAgentAccessModal}
                aria-label={isAgentUnlocked ? 'የደላላ ክፍል ዝጋ' : 'የደላላ መግቢያ'}
                title={isAgentUnlocked ? 'የደላላ ክፍል ዝጋ' : 'የደላላ መግቢያ'}
                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  isAgentUnlocked
                    ? 'bg-[#E5B94C] border-[#F3D680] text-[#072930] hover:brightness-105'
                    : 'bg-white/8 border-white/18 text-[#FAF6EC]/65 hover:text-[#F3DFA2] hover:bg-white/16 hover:border-[#E5B94C]/40'
                }`}
              >
                <i
                  className={`fa-solid ${isAgentUnlocked ? 'fa-lock-open' : 'fa-lock'} text-[10.5px] sm:text-[11px]`}
                ></i>
              </button>
            </div>
          </div>

          <div className="luxury-hairline h-px my-2.5" aria-hidden="true"></div>

          {/* Recessed Brushed-Gold Role Switcher (ገዢ / ሻጭ — ደላላ only when unlocked) */}
          <div
            className={`grid ${isAgentUnlocked ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 bg-black/25 p-1 rounded-2xl border border-white/10 sm:max-w-sm sm:mx-auto`}
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={currentRole === 'buyer'}
              onClick={() => setCurrentRole('buyer')}
              id="role-btn-buyer"
              className={`role-tab py-1.5 px-3 rounded-xl text-[13px] transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                currentRole === 'buyer'
                  ? 'font-extrabold luxury-gold-tab'
                  : 'font-semibold text-[#FAF6EC]/80 hover:text-[#FAF6EC] hover:bg-white/8'
              }`}
            >
              <i className="fa-solid fa-bag-shopping text-[11px]"></i>
              <span>ገዢ</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={currentRole === 'seller'}
              onClick={() => setCurrentRole('seller')}
              id="role-btn-seller"
              className={`role-tab py-1.5 px-3 rounded-xl text-[13px] transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                currentRole === 'seller'
                  ? 'font-extrabold luxury-gold-tab'
                  : 'font-semibold text-[#FAF6EC]/80 hover:text-[#FAF6EC] hover:bg-white/8'
              }`}
            >
              <i className="fa-solid fa-store text-[11px]"></i>
              <span>ሻጭ</span>
            </button>
            {isAgentUnlocked && (
              <button
                type="button"
                role="tab"
                aria-selected={currentRole === 'agent'}
                onClick={() => setCurrentRole('agent')}
                id="role-btn-agent"
                className={`role-tab py-1.5 px-3 rounded-xl text-[13px] transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  currentRole === 'agent'
                    ? 'font-extrabold luxury-gold-tab'
                    : 'font-semibold text-[#FAF6EC]/80 hover:text-[#FAF6EC] hover:bg-white/8'
                }`}
              >
                <i className="fa-solid fa-user-tie text-[11px]"></i>
                <span>ደላላ</span>
              </button>
            )}
          </div>
        </header>

        {/* Non-Intrusive Toast Notification */}
        <div
          id="toast-container"
          aria-live="polite"
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-sm pointer-events-none transition-all duration-300 ${
            toast.visible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4'
          }`}
        >
          <div className="glass-dark-ink text-white px-4 py-3 rounded-2xl flex items-center gap-3 text-sm font-semibold">
            <i
              id="toast-icon"
              className={
                toast.isGold
                  ? 'fa-solid fa-sparkles text-birr-goldBright text-base'
                  : 'fa-solid fa-circle-check text-birr-goldBright text-base'
              }
            ></i>
            <span id="toast-message">{toast.message}</span>
          </div>
        </div>

        {/* MAIN WORKSPACE AREA */}
        <main className={`px-3.5 sm:px-5 pt-3.5 ${currentRole === 'buyer' ? 'pb-24' : 'pb-8'}`}>
          {/* VIEW 1: BUYER WORKSPACE (ገዢ) */}
          {currentRole === 'buyer' && (
            <section id="view-buyer" className="fade-in">
              {/* Sub-view A: Marketplace Feed (ገበያ) */}
              {currentBottomTab === 'market' && (
                <div id="buyer-tab-market">
                  <PromoCarousel
                    onSelectCategory={(cat) => setCurrentCategory(cat)}
                    onOpenWishlist={() => openWishlistModal('')}
                    onSwitchToSeller={() => setCurrentRole('seller')}
                  />
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h2 className="text-lg font-extrabold text-[#072930] tracking-tight">ገበያ</h2>
                      <span
                        id="listing-count"
                        className="text-xs font-medium text-[#072930]/60 tabular-nums whitespace-nowrap"
                      >
                        · {filteredListings.length} ዕቃዎች
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (searchOpen || searchQuery) {
                            setSearchQuery('');
                            setSearchOpen(false);
                          } else {
                            setSearchOpen(true);
                          }
                        }}
                        aria-label={searchOpen || searchQuery ? 'ፍለጋ ዝጋ' : 'ፈልግ'}
                        aria-expanded={searchOpen || Boolean(searchQuery)}
                        title={searchOpen || searchQuery ? 'ፍለጋ ዝጋ' : 'ፈልግ'}
                        className={`w-8 h-8 rounded-full flex items-center justify-center border backdrop-blur-md transition-all cursor-pointer ${
                          searchOpen || searchQuery
                            ? 'bg-[#093A44]/90 text-[#F3D680] border-[#0D5560] shadow-xs'
                            : 'bg-[#E6F6FA]/75 text-[#0D5560] border-white/80 hover:bg-[#EFFAFF]/90 hover:border-[#7DD3E0]'
                        }`}
                      >
                        <i
                          className={`fa-solid ${
                            searchOpen || searchQuery ? 'fa-xmark' : 'fa-magnifying-glass'
                          } text-xs`}
                        ></i>
                      </button>
                    </div>
                  </div>

                  {/* Expandable Search Input (takes zero height when collapsed) */}
                  {(searchOpen || searchQuery) && (
                    <div className="relative mb-2.5 fade-in">
                      <i className="fa-solid fa-magnifying-glass absolute right-3.5 top-1/2 -translate-y-1/2 text-birr-forest/75 text-xs"></i>
                      <input
                        ref={searchInputRef}
                        type="text"
                        id="search-input"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="ገበያ ውስጥ ይፈልጉ... (ለምሳሌ፡ ቤት፣ ቪትዝ፣ ባጃጅ)"
                        className="w-full glass-input rounded-xl py-2 pr-9 pl-9 text-sm text-birr-ink placeholder-birr-ink/50 focus:outline-none focus:border-birr-forest focus:ring-2 focus:ring-birr-forest/20 transition-all"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            searchInputRef.current?.focus();
                          }}
                          aria-label="ፍለጋ አጽዳ"
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-birr-ink/10 hover:bg-birr-ink/20 text-birr-ink flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-xmark text-[10px]"></i>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Interactive Category Filter Tabs */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 mb-3.5">
                    {CATEGORIES.map((category) => {
                      const isActive = currentCategory === category;
                      return (
                        <button
                          key={category}
                          type="button"
                          onClick={() => setCurrentCategory(category)}
                          className={`cat-pill shrink-0 px-3.5 py-1.5 rounded-xl text-xs backdrop-blur-md transition-all whitespace-nowrap cursor-pointer ${
                            isActive
                              ? 'active font-extrabold bg-[#093A44]/90 text-[#F3D680] shadow-xs border border-[#7DD3E0]/45'
                              : 'font-semibold text-[#072930]/82 bg-[#E8F7FB]/65 border border-white/75 hover:border-[#7DD3E0]/75 hover:text-[#072930] hover:bg-[#F0FAFD]/80'
                          }`}
                        >
                          {category}
                        </button>
                      );
                    })}
                  </div>

                  {/* Responsive Luxury Marketplace Grid (2-col mobile, 3-col tablet, 4-col desktop) */}
                  <div
                    id="marketplace-grid"
                    className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4"
                  >
                    {listingsLoading ? (
                      Array.from({ length: 4 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="luxury-card rounded-2xl overflow-hidden animate-pulse"
                        >
                          <div className="aspect-[4/3] bg-[#0D5560]/12" />
                          <div className="p-3 space-y-2">
                            <div className="h-2.5 rounded bg-[#072930]/10 w-1/2" />
                            <div className="h-3.5 rounded bg-[#072930]/12 w-4/5" />
                            <div className="h-3.5 rounded bg-[#0D5560]/15 w-2/3 mt-2" />
                          </div>
                        </div>
                      ))
                    ) : listingsError ? (
                      <div className="col-span-full luxury-card rounded-2xl overflow-hidden fade-in">
                        <div className="birr-security-ribbon"></div>
                        <div className="p-5 text-center">
                          <div className="w-11 h-11 rounded-2xl bg-birr-crimson/10 border border-birr-crimson/25 text-birr-crimson flex items-center justify-center mx-auto mb-2.5">
                            <i className="fa-solid fa-wifi text-base"></i>
                          </div>
                          <h3 className="text-sm font-extrabold text-birr-ink">
                            ዕቃዎቹን መጫን አልተቻለም
                          </h3>
                          <p className="text-xs text-birr-ink/75 mt-1 max-w-xs mx-auto">
                            እባክዎ የኢንተርኔት ግንኙነትዎን ያረጋግጡና እንደገና ይሞክሩ።
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadListings()}
                            className="mt-3 w-full bg-gradient-to-r from-birr-ink to-birr-forest hover:brightness-110 text-white font-extrabold py-2.5 px-4 rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <i className="fa-solid fa-rotate-right text-birr-goldBright"></i>
                            <span>እንደገና ሞክር</span>
                          </button>
                        </div>
                      </div>
                    ) : filteredListings.length === 0 ? (
                      <>
                        <div className="col-span-full luxury-card rounded-2xl overflow-hidden fade-in">
                          <div className="birr-security-ribbon"></div>
                          <div className="p-5 text-center">
                            <div className="w-10 h-10 rounded-xl bg-birr-gold/20 border border-birr-gold/40 text-birr-ink flex items-center justify-center mx-auto mb-2">
                              <i className="fa-solid fa-wand-magic-sparkles text-base text-birr-forest"></i>
                            </div>
                            <h3 className="text-sm font-extrabold text-birr-ink">
                              የፈለጉት ዕቃ ገበያ ውስጥ አልተገኘም?
                            </h3>
                            <p className="text-xs text-birr-ink/75 mt-1 leading-relaxed max-w-xs mx-auto">
                              ፍላጎትዎን እዚህ ያስቀምጡ — ደላሎች አፈላልገው ያገናኙዎታል።
                            </p>
                            <div className="mt-3.5 flex gap-2 max-w-xs mx-auto">
                              {listings.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCurrentCategory('ሁሉም');
                                    setSearchQuery('');
                                  }}
                                  className="px-3.5 py-2.5 rounded-xl text-xs font-extrabold bg-white/90 border border-birr-gold/40 text-birr-ink hover:bg-white transition-all shrink-0 cursor-pointer"
                                >
                                  ሁሉንም አሳይ
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openWishlistModal(searchQuery.trim())}
                                className="flex-1 bg-gradient-to-r from-[#083B44] to-[#0E5E6C] hover:brightness-110 text-[#F3D680] font-extrabold py-2.5 px-4 rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <i className="fa-solid fa-plus"></i>
                                <span>ፍላጎቴን አስቀምጥ</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {listings.length > 0 && (
                          <>
                            <div className="col-span-full flex items-center justify-between pt-2">
                              <h3 className="text-xs font-extrabold text-[#072930]/82">
                                ሌሎች በገበያ ላይ ያሉ ዕቃዎች
                              </h3>
                              <button
                                type="button"
                                onClick={() => {
                                  setCurrentCategory('ሁሉም');
                                  setSearchQuery('');
                                }}
                                className="text-[11px] font-bold text-[#0D5560] hover:underline cursor-pointer"
                              >
                                ሁሉንም ይመልከቱ
                              </button>
                            </div>
                            {listings.slice(0, 4).map((item) => (
                              <ListingCard
                                key={`suggested-${item.id}`}
                                item={item}
                                onSelect={openDetailModal}
                                onKeyDown={handleCardKeyDown}
                              />
                            ))}
                          </>
                        )}
                      </>
                    ) : (
                      filteredListings.map((item) => (
                        <ListingCard
                          key={item.id}
                          item={item}
                          onSelect={openDetailModal}
                          onKeyDown={handleCardKeyDown}
                        />
                      ))
                    )}
                  </div>

                  {/* Subtle Luxury Footer Banner for Buyer Wishlist ("ፍላጎት ማስቀመጫ") */}
                  {filteredListings.length > 0 && (
                    <div
                      id="wishlist-footer-banner"
                      className="mt-5 luxury-card rounded-2xl p-4 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#093A44] text-[#F3D680] border border-[#7DD3E0]/35 flex items-center justify-center shrink-0">
                          <i className="fa-solid fa-wand-magic-sparkles text-sm"></i>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13px] font-extrabold text-[#072930]">የሚፈልጉትን ዕቃ አጡ?</p>
                          <p className="text-[11px] text-[#072930]/68 font-medium truncate">
                            ፍላጎትዎን ያስቀምጡ — ደላሎች አፈላልገው ያገናኙዎታል
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openWishlistModal('')}
                        className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-extrabold luxury-gold-tab hover:brightness-105 transition-all cursor-pointer whitespace-nowrap"
                      >
                        + ፍላጎት አስቀምጥ
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Sub-view B: My Orders & Saved Wishes (ትዕዛዞቼ) */}
              {currentBottomTab === 'orders' && (
                <div id="buyer-tab-orders" className="fade-in space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-extrabold text-birr-ink">ትዕዛዞቼ እና ፍላጎቶቼ</h2>
                      <p className="text-xs text-birr-ink/75 font-medium">
                        የግዢ ጥያቄዎችዎ እና ለደላላ የተላኩ ፍላጎቶች
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openWishlistModal('')}
                      className="px-3 py-1.5 rounded-xl bg-birr-forest text-white text-xs font-extrabold shadow-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-plus text-[10px]"></i>
                      <span>አዲስ ፍላጎት</span>
                    </button>
                  </div>

                  {/* Saved Buyer Wishes Section */}
                  <div id="buyer-wishes-section">
                    <h3 className="text-xs font-extrabold text-birr-ink/80 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                      <i className="fa-solid fa-bookmark text-birr-gold"></i>
                      <span>የተቀመጡ የገዢ ፍላጎቶች (ፍላጎት ማስቀመጫ)</span>
                    </h3>
                    <div id="wishes-list" className="space-y-2.5">
                      {buyerWishes.length === 0 ? (
                        <div className="glass-card rounded-2xl p-4 text-center text-xs text-birr-ink/70">
                          እስካሁን ያስቀመጡት የፍላጎት ጥያቄ የለም።
                        </div>
                      ) : (
                        buyerWishes.map((w) => {
                          const isMatched = w.status === 'matched';
                          return (
                            <div key={w.wishId} className="glass-card rounded-3xl p-4 border-birr-gold/55">
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-birr-ink/60">
                                  #{w.wishId} • {w.category} • {w.timestamp}
                                </span>
                                {isMatched ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-birr-forest/15 text-birr-forest border border-birr-forest/25">
                                    <i className="fa-solid fa-circle-check"></i> ደላላ ተመድቧል
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-birr-gold/25 text-birr-ink border border-birr-gold/45">
                                    <i className="fa-solid fa-hourglass-half text-amber-800"></i> በመጠባበቅ ላይ
                                  </span>
                                )}
                              </div>

                              <h4 className="text-base font-extrabold text-birr-ink">
                                {w.description}
                              </h4>
                              <p className="text-xs font-extrabold text-birr-forest mt-0.5">
                                የበጀት ግምት፦ {formatBirr(w.budget)}
                              </p>
                              {w.note && <p className="text-xs text-birr-ink/75 mt-1">{w.note}</p>}

                              <div className="mt-2.5 bg-white/65 rounded-2xl p-2.5 border border-white/80 text-[11px]">
                                {isMatched ? (
                                  <p className="text-birr-forest font-extrabold">
                                    ✓{' '}
                                    {w.agentReply ||
                                      'ደላላው ተመሳሳይ አቅራቢ አግኝቷል! በስልክ ቁጥር 0911959146/0915866263 ይገናኙ።'}
                                  </p>
                                ) : (
                                  <p className="text-amber-900 font-semibold">
                                    ⏳ ፍላጎትዎ ለተረጋገጡ የአለታ ወንዶ ደላሎች ተላልፏል።
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Direct Item Purchase Requests Section */}
                  <div className="pt-1">
                    <h3 className="text-xs font-extrabold text-birr-ink/80 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                      <i className="fa-solid fa-handshake text-birr-forest"></i>
                      <span>የቀጥታ ግዢ ጥያቄዎች</span>
                    </h3>
                    <div id="orders-list" className="space-y-3">
                      {orders.length === 0 ? (
                        <div className="glass-card rounded-2xl p-4 text-center text-xs text-birr-ink/70">
                          እስካሁን ምንም ቀጥታ የግዢ ጥያቄ አላስገቡም።
                        </div>
                      ) : (
                        orders.map((ord) => {
                          const isVerified = ord.status === 'verified';
                          return (
                            <div key={ord.orderId} className="glass-card rounded-3xl p-4">
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-birr-ink/60">
                                  #{ord.orderId} • {ord.timestamp}
                                </span>
                                {isVerified ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-birr-forest/15 text-birr-forest border border-birr-forest/25">
                                    <i className="fa-solid fa-circle-check"></i> ደላላ ተመድቧል
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-birr-gold/25 text-birr-ink border border-birr-gold/45">
                                    <i className="fa-solid fa-clock text-amber-800"></i> በመጠባበቅ ላይ
                                  </span>
                                )}
                              </div>

                              <h4 className="text-base font-extrabold text-birr-ink">
                                {ord.itemTitle}
                              </h4>
                              <p className="text-sm font-extrabold text-birr-forest mt-0.5">
                                {formatBirr(ord.price)}
                              </p>

                              <div className="mt-2.5 bg-white/65 rounded-2xl p-3 border border-white/80 text-xs text-birr-ink/80 space-y-1">
                                {ord.location ? (
                                  <p>
                                    <span className="font-extrabold text-birr-ink">ቦታ፦</span>{' '}
                                    {ord.location}
                                  </p>
                                ) : null}
                                <p>
                                  <span className="font-extrabold text-birr-ink">መልዕክት፦</span>{' '}
                                  {ord.note}
                                </p>
                                <p
                                  className={`pt-1 text-[11px] ${
                                    isVerified
                                      ? 'text-birr-forest font-extrabold'
                                      : 'text-amber-900 font-semibold'
                                  }`}
                                >
                                  {isVerified
                                    ? '✓ ደላላው ከሻጩ ጋር ተነጋግሯል፤ የመገናኛ ቀጠሮ ተይዟል (ስልክ፡ 0911959146/0915866263)።'
                                    : '⏳ ደላላው የንብረቱን ትክክለኛነት እያረጋገጠ ነው። ማንነትዎ ስውር ነው።'}
                                </p>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* VIEW 2: SELLER WORKSPACE (ሻጭ) */}
          {currentRole === 'seller' && (
            <section id="view-seller" className="fade-in space-y-5">
              <div className="glass-card rounded-3xl overflow-hidden">
                <div className="birr-security-ribbon"></div>
                <div className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h2 className="text-base font-extrabold text-birr-ink">አዲስ ዕቃ / ንብረት ይለጥፉ</h2>
                      <p className="text-xs text-birr-ink/75">
                        ስልክ ቁጥርዎ ከህዝብ ስውር ነው፤ ደላላው ብቻ ያገናኝዎታል
                      </p>
                    </div>
                    <span className="w-9 h-9 rounded-2xl bg-birr-forest/15 border border-birr-forest/25 text-birr-forest flex items-center justify-center shrink-0">
                      <i className="fa-solid fa-plus text-sm"></i>
                    </span>
                  </div>

                  <form id="seller-form" onSubmit={handlePostItem} className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="item-category"
                          className="block text-xs font-bold text-birr-ink mb-1"
                        >
                          ምድብ *
                        </label>
                        <select
                          id="item-category"
                          value={itemCategory}
                          onChange={(e) => setItemCategory(e.target.value as ItemCategory)}
                          className="w-full glass-input rounded-xl px-3 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                        >
                          {ITEM_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="item-price"
                          className="block text-xs font-bold text-birr-ink mb-1"
                        >
                          ዋጋ (በብር) *
                        </label>
                        <input
                          type="number"
                          id="item-price"
                          required
                          min={1}
                          value={itemPrice}
                          onChange={(e) => setItemPrice(e.target.value)}
                          placeholder="ለምሳሌ፡ 150000"
                          className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="item-title"
                        className="block text-xs font-bold text-birr-ink mb-1"
                      >
                        የዕቃው / ንብረቱ ስም *
                      </label>
                      <input
                        type="text"
                        id="item-title"
                        required
                        value={itemTitle}
                        onChange={(e) => setItemTitle(e.target.value)}
                        placeholder="ለምሳሌ፡ ባለ 2 ክፍል ዘመናዊ ቤት"
                        className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="item-location"
                          className="block text-xs font-bold text-birr-ink mb-1"
                        >
                          ሰፈር / አካባቢ <span className="text-birr-ink/50 font-medium">(አማራጭ)</span>
                        </label>
                        <input
                          type="text"
                          id="item-location"
                          maxLength={60}
                          value={itemLocation}
                          onChange={(e) => setItemLocation(e.target.value)}
                          placeholder="ለምሳሌ፡ መሀል ከተማ"
                          className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="seller-phone"
                          className="block text-xs font-bold text-birr-ink mb-1"
                        >
                          የሻጭ ስልክ (ስውር) *
                        </label>
                        <input
                          type="tel"
                          id="seller-phone"
                          required
                          value={sellerPhone}
                          onChange={(e) => setSellerPhone(e.target.value)}
                          className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="item-desc"
                        className="block text-xs font-bold text-birr-ink mb-1"
                      >
                        አጭር መግለጫ
                      </label>
                      <textarea
                        id="item-desc"
                        rows={2}
                        value={itemDesc}
                        onChange={(e) => setItemDesc(e.target.value)}
                        placeholder="የዕቃውን ሁኔታ፣ ስፋት ወይም ተጨማሪ መረጃ እዚህ ይጻፉ..."
                        className="w-full glass-input rounded-xl px-3.5 py-2 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full bg-gradient-to-r from-birr-forest to-birr-sage hover:from-birr-ink hover:to-birr-forest active:scale-[0.99] text-white font-extrabold py-3.5 px-4 rounded-xl text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <i className="fa-solid fa-paper-plane text-birr-goldBright"></i>
                      <span>ለደላላ ማረጋገጫ ላክ</span>
                    </button>
                  </form>
                </div>
              </div>

              {/* Seller's Active Listings */}
              <div>
                <h3 className="text-sm font-extrabold text-birr-ink mb-2.5 flex items-center justify-between">
                  <span>እርስዎ የለጠፏቸው ዕቃዎች</span>
                  <span
                    id="seller-count"
                    className="text-xs font-extrabold text-birr-forest bg-white/75 border border-birr-forest/25 px-2.5 py-0.5 rounded-full"
                  >
                    {userListings.length}
                  </span>
                </h3>
                <div id="seller-listings-container" className="space-y-2.5">
                  {userListings.length === 0 ? (
                    <div className="glass-card rounded-2xl border-dashed p-5 text-center text-xs font-medium text-birr-ink/70">
                      እስካሁን አዲስ ዕቃ አልለጠፉም። ከላይ ያለውን ቅጽ በመሙላት ይሞክሩ።
                    </div>
                  ) : (
                    userListings.map((item) => {
                      const isPending = item.approvalStatus === 'pending';
                      return (
                        <div
                          key={item.id}
                          className="glass-card rounded-2xl p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span>{item.emoji}</span>
                              <h4 className="text-sm font-extrabold text-birr-ink truncate">
                                {item.title}
                              </h4>
                            </div>
                            <p className="text-xs font-extrabold text-birr-forest mt-0.5">
                              {formatBirr(item.price)}
                              {item.location ? ` • ${item.location}` : ''}
                            </p>
                            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                              {isPending ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                                  <i className="fa-solid fa-clock text-[9px]"></i>
                                  <span>የደላላ ማረጋገጫ በመጠባበቅ ላይ</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold bg-birr-forest/15 text-birr-forest border border-birr-forest/25">
                                  <i className="fa-solid fa-circle-check text-[9px]"></i>
                                  <span>ተረጋግጦ ገበያ ላይ</span>
                                </span>
                              )}
                            </div>
                          </div>
                          {item.docId && (
                            <button
                              type="button"
                              onClick={() => requestDeleteListing(item, 'seller')}
                              aria-label={`${item.title} ሰርዝ`}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-[11px] font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-all cursor-pointer"
                            >
                              <i className="fa-solid fa-trash-can text-[10px]"></i>
                              <span>ሰርዝ</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </section>
          )}

          {/* VIEW 3: BROKER WORKSPACE (ደላላ — visible ONLY when unlocked) */}
          {currentRole === 'agent' && isAgentUnlocked && (
            <section id="view-agent" className="fade-in space-y-4">
              {/* Verified Broker & 2% Commission Tracker Card */}
              <div className="glass-dark-ink text-white rounded-3xl p-4 relative overflow-hidden">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-gradient-to-r from-birr-gold to-birr-goldBright text-birr-ink mb-2">
                      <i className="fa-solid fa-certificate"></i> የተረጋገጠ ደላላ #
                      {agentLabel || 'AW-04'}
                    </span>
                    <h2 className="text-base font-extrabold">የደላላ ማጣሪያ እና ኮሚሽን ቋት</h2>
                    <p className="text-xs text-white/80 mt-0.5">
                      የገዢ ጥያቄዎችን እና ያልተገኙ ዕቃዎች ፍላጎትን ያገናኙ
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={lockAgentPortal}
                    className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-white/12 hover:bg-white/20 border border-white/20 text-white transition-all cursor-pointer"
                  >
                    <i className="fa-solid fa-right-from-bracket text-birr-goldBright"></i>
                    <span>ውጣ</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-white/15">
                  <div className="bg-white/10 backdrop-blur-md rounded-2xl p-2.5 border border-white/15">
                    <p className="text-[11px] text-white/75">ጠቅላላ የተገኘ ኮሚሽን (2%)</p>
                    <p
                      id="agent-total-commission"
                      className="text-base font-extrabold text-birr-goldBright mt-0.5"
                    >
                      {formatBirr(totalCommission)}
                    </p>
                  </div>
                  <div className="bg-white/10 backdrop-blur-md rounded-2xl p-2.5 border border-white/15">
                    <p className="text-[11px] text-white/75">ክትትል የሚፈልጉ</p>
                    <p id="agent-pending-count" className="text-base font-extrabold text-white mt-0.5">
                      {pendingTotal} ጉዳዮች
                    </p>
                  </div>
                </div>
              </div>

              {/* Three Clean Sub-Tabs inside Broker View */}
              <div className="grid grid-cols-3 gap-1.5 bg-white/55 backdrop-blur-md p-1 rounded-2xl border border-birr-gold/35">
                <button
                  type="button"
                  onClick={() => setCurrentAgentSubTab('listings')}
                  id="agent-subtab-listings"
                  className={`py-2.5 px-2 rounded-xl text-[11px] sm:text-xs transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                    currentAgentSubTab === 'listings'
                      ? 'font-extrabold bg-birr-ink text-white shadow-xs'
                      : 'font-bold text-birr-ink hover:bg-white/60'
                  }`}
                >
                  <span>ልጥፎች</span>
                  <span
                    id="agent-listings-badge"
                    className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                      pendingListingsCount > 0
                        ? 'bg-amber-400 text-birr-ink font-extrabold'
                        : 'bg-birr-gold text-birr-ink'
                    }`}
                  >
                    {pendingListingsCount > 0 ? pendingListingsCount : agentListings.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentAgentSubTab('deals')}
                  id="agent-subtab-deals"
                  className={`py-2.5 px-2 rounded-xl text-[11px] sm:text-xs transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                    currentAgentSubTab === 'deals'
                      ? 'font-extrabold bg-birr-ink text-white shadow-xs'
                      : 'font-bold text-birr-ink hover:bg-white/60'
                  }`}
                >
                  <span>ግዢዎች</span>
                  <span
                    id="agent-deals-badge"
                    className="px-1.5 py-0.5 rounded-full text-[10px] bg-birr-gold text-birr-ink"
                  >
                    {agentOrders.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentAgentSubTab('wishes')}
                  id="agent-subtab-wishes"
                  className={`py-2.5 px-2 rounded-xl text-[11px] sm:text-xs transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                    currentAgentSubTab === 'wishes'
                      ? 'font-extrabold bg-birr-ink text-white shadow-xs'
                      : 'font-bold text-birr-ink hover:bg-white/60'
                  }`}
                >
                  <span>ፍላጎቶች</span>
                  <span
                    id="agent-wishes-badge"
                    className="px-1.5 py-0.5 rounded-full text-[10px] bg-birr-forest text-white"
                  >
                    {agentWishes.length}
                  </span>
                </button>
              </div>

              {/* Broker Sub-tab 0: Listings Approval Queue & Seller Contacts ("ልጥፎች") */}
              {currentAgentSubTab === 'listings' && (
                <div id="agent-panel-listings" className="space-y-3">
                  {agentListings.length === 0 ? (
                    <div className="glass-card rounded-3xl p-6 text-center text-xs text-birr-ink/70 font-semibold">
                      እስካሁን ለማረጋገጫ የቀረበ አዲስ ልጥፍ የለም።
                    </div>
                  ) : (
                    agentListings.map((item) => {
                      const isPending = item.approvalStatus === 'pending';
                      const isBusy = busyListingDocId === item.docId;
                      return (
                        <div
                          key={item.docId}
                          className={`glass-card rounded-3xl p-4 space-y-3 ${
                            isPending ? 'ring-2 ring-amber-400/70' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                                <span className="text-[10.5px] font-bold text-birr-ink/65">
                                  {item.emoji} {item.category}
                                </span>
                                {isPending ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                                    <i className="fa-solid fa-clock text-[9px]"></i>
                                    <span>ማረጋገጫ ይጠብቃል</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-birr-forest/15 text-birr-forest border border-birr-forest/25">
                                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                                    <span>ተረጋግጦ ገበያ ላይ</span>
                                  </span>
                                )}
                              </div>
                              <h4 className="text-base font-extrabold text-birr-ink leading-snug">
                                {item.title}
                              </h4>
                              <p className="text-xs font-extrabold text-birr-forest mt-0.5">
                                {formatBirr(item.price)}
                              </p>
                            </div>
                          </div>

                          {/* Broker-only Seller Address & Contact Box */}
                          <div className="bg-white/78 rounded-2xl p-3 border border-birr-gold/35 text-xs space-y-1.5">
                            <p className="text-[11px] font-extrabold text-birr-ink flex items-center gap-1.5">
                              <i className="fa-solid fa-address-card text-birr-forest"></i>
                              <span>የሻጭ አድራሻ እና መረጃ (ለደላላ ብቻ)</span>
                            </p>
                            <p className="text-birr-ink/85 flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold">ስልክ፦</span>
                              {item.sellerPhone ? (
                                <a
                                  href={`tel:${item.sellerPhone}`}
                                  className="font-extrabold text-birr-forest underline underline-offset-2"
                                >
                                  {item.sellerPhone}
                                </a>
                              ) : (
                                <span className="text-birr-ink/55">አልተመዘገበም</span>
                              )}
                            </p>
                            <p className="text-birr-ink/85">
                              <span className="font-bold">ሰፈር / አድራሻ፦</span>{' '}
                              {item.location || 'አልተገለጸም'}
                            </p>
                            <p className="text-birr-ink/75 leading-relaxed">
                              <span className="font-bold">መግለጫ፦</span> {item.description}
                            </p>
                          </div>

                          <div className="flex gap-2">
                            {isPending && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void approveListingByAgent(item.docId)}
                                className="flex-1 bg-gradient-to-r from-birr-forest to-birr-sage hover:from-birr-ink hover:to-birr-forest text-white font-extrabold py-2.5 px-3 rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                              >
                                <i
                                  className={`fa-solid ${isBusy ? 'fa-spinner fa-spin' : 'fa-circle-check'} text-birr-goldBright`}
                                ></i>
                                <span>{isBusy ? 'በማረጋገጥ ላይ...' : 'አረጋግጥና ፍቀድ'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => requestDeleteListing(item, 'agent')}
                              className={`${
                                isPending ? 'shrink-0 px-3.5' : 'w-full px-4'
                              } bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-extrabold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer`}
                            >
                              <i className="fa-solid fa-trash-can text-[11px]"></i>
                              <span>አውርድ / ሰርዝ</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Agent Sub-tab 1: Direct Buy Requests ("የግዢ ጥያቄዎች") */}
              {currentAgentSubTab === 'deals' && (
                <div id="agent-panel-deals" className="space-y-3">
                  <div id="agent-deals-list" className="space-y-3">
                    {agentOrders.length === 0 ? (
                      <div className="glass-card rounded-3xl p-6 text-center text-xs text-birr-ink/70 font-semibold">
                        እስካሁን የቀረበ የግዢ ጥያቄ የለም።
                      </div>
                    ) : (
                    agentOrders.map((ord) => {
                      const isVerified = ord.status === 'verified';
                      const matchedListing = findBrokerListingForOrder(ord);
                      return (
                        <div key={ord.orderId} className="glass-card rounded-3xl p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-[11px] font-bold text-birr-ink/60">
                                ትዕዛዝ #{ord.orderId}
                              </span>
                              <h4 className="text-base font-extrabold text-birr-ink">
                                {ord.itemTitle}
                              </h4>
                              <p className="text-xs font-extrabold text-birr-forest">
                                {formatBirr(ord.price)}
                              </p>
                            </div>
                            <div className="text-left bg-birr-gold/20 border border-birr-gold/45 px-2.5 py-1.5 rounded-2xl">
                              <p className="text-[10px] font-bold text-birr-ink/80">ኮሚሽን (2%)</p>
                              <p className="text-xs font-extrabold text-birr-ink">
                                {formatBirr(ord.commission)}
                              </p>
                            </div>
                          </div>

                          <div className="bg-white/70 rounded-2xl p-3 border border-white/80 text-xs space-y-1">
                            <p className="text-[11px] font-extrabold text-birr-ink flex items-center gap-1.5">
                              <i className="fa-solid fa-eye-slash text-birr-gold"></i>
                              <span>ሚስጥራዊ የገዢ እና የሻጭ መረጃ፦</span>
                            </p>
                            <p className="text-birr-ink/85">
                              <span className="font-bold">ገዢ፦</span> {ord.buyerName} (
                              {ord.buyerPhone})
                            </p>
                            <p className="text-birr-ink/75">
                              <span className="font-bold">ፍላጎት፦</span> {ord.note}
                            </p>
                            {matchedListing && (
                              <div className="pt-1.5 mt-1.5 border-t border-birr-ink/10 space-y-0.5">
                                <p className="text-birr-ink/85">
                                  <span className="font-bold">የሻጭ ስልክ፦</span>{' '}
                                  {matchedListing.sellerPhone ? (
                                    <a
                                      href={`tel:${matchedListing.sellerPhone}`}
                                      className="font-extrabold text-birr-forest underline underline-offset-2"
                                    >
                                      {matchedListing.sellerPhone}
                                    </a>
                                  ) : (
                                    <span className="text-birr-ink/55">አልተመዘገበም</span>
                                  )}
                                </p>
                                <p className="text-birr-ink/85">
                                  <span className="font-bold">የሻጭ አድራሻ፦</span>{' '}
                                  {matchedListing.location || ord.location || 'አልተገለጸም'}
                                </p>
                              </div>
                            )}
                          </div>

                          {isVerified ? (
                            <div className="w-full py-2.5 px-3 rounded-xl bg-birr-forest/15 border border-birr-forest/25 text-birr-forest text-xs font-extrabold text-center flex items-center justify-center gap-1.5">
                              <i className="fa-solid fa-circle-check"></i>
                              <span>ተጠናቋል • ዕቃው ከገበያው ወርዷል</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => approveDealByAgent(ord.orderId)}
                              className="w-full bg-gradient-to-r from-birr-gold to-birr-goldBright hover:brightness-105 active:scale-[0.99] text-birr-ink font-extrabold py-3 px-4 rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <i className="fa-solid fa-shield-check"></i>
                              <span>ግብይቱን አረጋግጥና ከገበያ አውርድ</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                    )}
                  </div>
                </div>
              )}

              {/* Agent Sub-tab 2: Buyer Wishlist Requests ("የገዢዎች ፍላጎት") */}
              {currentAgentSubTab === 'wishes' && (
                <div id="agent-panel-wishes" className="space-y-3">
                  <div id="agent-wishes-list" className="space-y-3">
                    {agentWishes.length === 0 ? (
                      <div className="glass-card rounded-3xl p-6 text-center text-xs text-birr-ink/70 font-semibold">
                        እስካሁን የተመዘገበ የገዢ ፍላጎት የለም።
                      </div>
                    ) : (
                    agentWishes.map((w) => {
                      const isMatched = w.status === 'matched';
                      const estCommission = Math.round(w.budget * 0.02);
                      return (
                        <div
                          key={w.wishId}
                          className="glass-card rounded-3xl p-4 space-y-3 border-birr-gold/55"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-birr-forest">
                                <i className="fa-solid fa-wand-magic-sparkles"></i> ፍላጎት #{w.wishId}{' '}
                                • {w.category}
                              </span>
                              <h4 className="text-base font-extrabold text-birr-ink mt-0.5">
                                {w.description}
                              </h4>
                              <p className="text-xs font-extrabold text-birr-forest">
                                የበጀት ግምት፦ {formatBirr(w.budget)}
                              </p>
                            </div>
                            <div className="text-left bg-birr-gold/20 border border-birr-gold/45 px-2.5 py-1.5 rounded-2xl">
                              <p className="text-[10px] font-bold text-birr-ink/80">ግምት ኮሚሽን</p>
                              <p className="text-xs font-extrabold text-birr-ink">
                                {formatBirr(estCommission)}
                              </p>
                            </div>
                          </div>

                          <div className="bg-white/70 rounded-2xl p-3 border border-white/80 text-xs space-y-1">
                            <p className="text-birr-ink/85">
                              <span className="font-bold">ፈላጊ ገዢ፦</span> {w.buyerName} (
                              {w.buyerPhone})
                            </p>
                            {w.note && (
                              <p className="text-birr-ink/75">
                                <span className="font-bold">ማስታወሻ፦</span> {w.note}
                              </p>
                            )}
                          </div>

                          {isMatched ? (
                            <div className="w-full py-2.5 px-3 rounded-xl bg-birr-forest/15 border border-birr-forest/25 text-birr-forest text-xs font-extrabold text-center flex items-center justify-center gap-1.5">
                              <i className="fa-solid fa-circle-check"></i>
                              <span>ለገዢው ምላሽ ተልኳል • ኮሚሽን ተመዝግቧል</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => matchWishByAgent(w.wishId)}
                              className="w-full bg-gradient-to-r from-birr-forest to-birr-sage hover:from-birr-ink hover:to-birr-forest active:scale-[0.99] text-white font-extrabold py-3 px-4 rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <i className="fa-solid fa-magnifying-glass-plus text-birr-goldBright"></i>
                              <span>ዕቃውን አግኝቻለሁ / ምላሽ ስጥ</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </main>

        {/* BOTTOM NAVIGATION BAR (Buyer Mode Only: ገበያ / ትዕዛዞቼ) */}
        {currentRole === 'buyer' && (
          <nav
            id="buyer-bottom-nav"
            className="fixed bottom-0 left-0 right-0 z-30 px-3 pb-3 pt-1 pointer-events-none"
          >
            <div className="max-w-md mx-auto luxury-bottom-nav rounded-2xl p-1 grid grid-cols-2 gap-1.5 pointer-events-auto">
              <button
                type="button"
                onClick={() => setCurrentBottomTab('market')}
                id="nav-btn-market"
                className={`py-2.5 px-4 rounded-xl text-sm transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                  currentBottomTab === 'market'
                    ? 'font-extrabold bg-[#093A44]/92 text-[#F3D680] shadow-xs border border-[#7DD3E0]/35'
                    : 'font-bold text-[#072930]/75 hover:bg-[#0D5560]/8'
                }`}
              >
                <i className="fa-solid fa-shop text-xs"></i>
                <span>ገበያ</span>
              </button>
              <button
                type="button"
                onClick={() => setCurrentBottomTab('orders')}
                id="nav-btn-orders"
                className={`py-2.5 px-4 rounded-xl text-sm transition-all flex items-center justify-center gap-2 relative cursor-pointer whitespace-nowrap ${
                  currentBottomTab === 'orders'
                    ? 'font-extrabold bg-[#093A44]/92 text-[#F3D680] shadow-xs border border-[#7DD3E0]/35'
                    : 'font-bold text-[#072930]/75 hover:bg-[#0D5560]/8'
                }`}
              >
                <i className="fa-solid fa-receipt text-xs"></i>
                <span>ትዕዛዞቼ</span>
                <span
                  id="orders-badge"
                  className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-[#E5B94C] text-[#072930] tabular-nums"
                >
                  {totalBadgeCount}
                </span>
              </button>
            </div>
          </nav>
        )}
      </div>

      {/* MODAL 0: INTERACTIVE ITEM DETAIL DRAWER / MODAL */}
      {activeDetailItem && (
        <div
          id="detail-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-birr-ink/55 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="bg-[#E7F5F9]/92 backdrop-blur-2xl w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-birr-gold/50 fade-in max-h-[90vh] flex flex-col">
            <div className="birr-security-ribbon shrink-0"></div>

            {/* Modal Top Header */}
            <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <span
                  id="detail-category-badge"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-extrabold bg-white/85 border border-birr-gold/35 text-birr-ink"
                >
                  {activeDetailItem.emoji} {activeDetailItem.category}
                </span>
                {activeDetailItem.approvalStatus === 'pending' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                    <i className="fa-solid fa-clock text-[10px]"></i> በማረጋገጫ ላይ
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-birr-forest/15 text-birr-forest border border-birr-forest/25">
                    <i className="fa-solid fa-circle-check text-[10px]"></i> የተረጋገጠ
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="ዝጋ"
                className="w-8 h-8 rounded-full bg-white/85 border border-gray-200 text-birr-ink hover:bg-white flex items-center justify-center shrink-0 shadow-2xs cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {/* Scrollable Detail Content */}
            <div className="px-5 pb-5 overflow-y-auto space-y-3.5">
              {/* Full-Bleed Luxury Photo Banner */}
              <div
                id="detail-visual-box"
                className="w-full rounded-2xl overflow-hidden border border-[#C89D3C]/35 relative shadow-sm"
              >
                <ListingMedia item={activeDetailItem} aspectClass="aspect-[16/10]" />
                <div className="bg-[#E6F5F9]/85 backdrop-blur-md px-3 py-1.5 border-t border-white/60 flex items-center justify-between text-[11px]">
                  <span id="detail-condition-pill" className="font-bold text-[#072930]/80 truncate">
                    ሁኔታ፦ {activeDetailItem.condition || 'ንጹህ / ዝግጁ'}
                  </span>
                  <span
                    className={`font-extrabold shrink-0 ${
                      activeDetailItem.approvalStatus === 'pending'
                        ? 'text-amber-800'
                        : 'text-[#0D5560]'
                    }`}
                  >
                    {activeDetailItem.approvalStatus === 'pending'
                      ? 'በደላላ ማረጋገጫ ላይ'
                      : 'በደላላ የተረጋገጠ'}
                  </span>
                </div>
              </div>

              {/* Title & Price */}
              <div>
                <h3
                  id="detail-title"
                  className="text-lg font-extrabold text-birr-ink leading-snug"
                >
                  {activeDetailItem.title}
                </h3>
                <div className="mt-1.5 inline-flex items-baseline gap-2 px-3.5 py-1.5 rounded-2xl bg-birr-forest/12 border border-birr-forest/25">
                  <span
                    id="detail-price"
                    className="text-xl font-extrabold text-birr-forest tracking-tight"
                  >
                    {formatBirr(activeDetailItem.price)}
                  </span>
                  <span className="text-[11px] font-bold text-birr-ink/65">(ድርድር አለው)</span>
                </div>
              </div>

              {/* Structured Specs Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-white/75 backdrop-blur-md rounded-2xl p-3 border border-white/90">
                  <p className="text-[10px] font-bold text-birr-ink/60">አካባቢ / ሰፈር</p>
                  <p
                    id="detail-location"
                    className="text-xs font-extrabold text-birr-ink mt-0.5 flex items-center gap-1"
                  >
                    <i className="fa-solid fa-location-dot text-birr-forest"></i>{' '}
                    {activeDetailItem.location || 'አልተገለጸም'}
                  </p>
                </div>
                <div className="bg-white/75 backdrop-blur-md rounded-2xl p-3 border border-white/90">
                  <p className="text-[10px] font-bold text-birr-ink/60">የሻጭ ሁኔታ</p>
                  <p
                    id="detail-seller"
                    className="text-xs font-extrabold text-birr-ink mt-0.5 flex items-center gap-1"
                  >
                    <i className="fa-solid fa-user-shield text-birr-gold"></i>{' '}
                    {activeDetailItem.sellerCode}
                  </p>
                </div>
              </div>

              {/* Key Highlights / Specifications */}
              <div className="bg-white/75 backdrop-blur-md rounded-2xl p-3.5 border border-birr-gold/30 space-y-1.5">
                <p className="text-xs font-extrabold text-birr-ink flex items-center gap-1.5">
                  <i className="fa-solid fa-list-check text-birr-forest"></i>
                  <span>ዝርዝር መረጃ እና መግለጫ</span>
                </p>
                <p
                  id="detail-specs"
                  className="text-[11px] font-bold text-birr-forest bg-birr-forest/8 px-2.5 py-1.5 rounded-xl"
                >
                  {activeDetailItem.specs ||
                    (activeDetailItem.location
                      ? `${activeDetailItem.category} • በአለታ ወንዶ ${activeDetailItem.location}`
                      : activeDetailItem.category)}
                </p>
                <p id="detail-desc" className="text-xs text-birr-ink/85 leading-relaxed pt-0.5">
                  {activeDetailItem.description}
                </p>
              </div>

              {/* Optional Inline Quick Question Box for Agent */}
              {askAgentOpen && (
                <div
                  id="ask-agent-box"
                  className="bg-white/85 rounded-2xl p-3 border border-birr-forest/35 space-y-2 fade-in"
                >
                  <label
                    htmlFor="agent-quick-question"
                    className="block text-xs font-extrabold text-birr-ink"
                  >
                    ለደላላው ጥያቄዎን ይጻፉ፦
                  </label>
                  <div className="flex gap-2">
                    <input
                      ref={quickQuestionInputRef}
                      type="text"
                      id="agent-quick-question"
                      value={agentQuickQuestion}
                      onChange={(e) => setAgentQuickQuestion(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          submitQuickAgentQuestion();
                        }
                      }}
                      placeholder="ለምሳሌ፡ ዋጋው ምን ያህል ይቀንሳል? ካርታ አለው?"
                      className="flex-1 glass-input rounded-xl px-3 py-2 text-xs text-birr-ink focus:outline-none focus:border-birr-forest"
                    />
                    <button
                      type="button"
                      onClick={submitQuickAgentQuestion}
                      className="px-3.5 py-2 rounded-xl bg-birr-ink text-birr-goldBright text-xs font-extrabold shrink-0 cursor-pointer"
                    >
                      ላክ
                    </button>
                  </div>
                </div>
              )}

              {/* Prominent Action Buttons */}
              {activeDetailItem.approvalStatus === 'pending' && (
                <p className="text-[11px] font-bold text-amber-900 bg-amber-100/90 border border-amber-300 rounded-xl px-3 py-2 flex items-center gap-2">
                  <i className="fa-solid fa-clock text-amber-700"></i>
                  <span>ደላላው ዕቃውን ካረጋገጠ በኋላ የግዢ ጥያቄ መላክ በተኑ ይከፈታል።</span>
                </p>
              )}

              <div className="pt-1 grid grid-cols-5 gap-2.5">
                <button
                  type="button"
                  onClick={() => setAskAgentOpen((prev) => !prev)}
                  className="col-span-2 py-3.5 px-3 rounded-2xl text-xs font-extrabold bg-white/85 hover:bg-white text-birr-ink border border-birr-gold/50 shadow-2xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-comment-dots text-birr-forest"></i>
                  <span>ለደላላ ጥያቄ ጠይቅ</span>
                </button>
                <button
                  type="button"
                  id="detail-buy-btn"
                  disabled={activeDetailItem.approvalStatus === 'pending'}
                  onClick={() => {
                    const target = activeDetailItem;
                    if (target.approvalStatus === 'pending') return;
                    closeDetailModal();
                    openOrderModal(target);
                  }}
                  className={`col-span-3 py-3.5 px-4 rounded-2xl text-xs sm:text-sm font-extrabold shadow-md transition-all flex items-center justify-center gap-2 ${
                    activeDetailItem.approvalStatus === 'pending'
                      ? 'bg-slate-300 text-slate-600 border border-slate-400/50 cursor-not-allowed shadow-none'
                      : 'bg-gradient-to-r from-birr-forest to-birr-sage hover:from-birr-ink hover:to-birr-forest text-white cursor-pointer'
                  }`}
                >
                  <i
                    className={`fa-solid ${
                      activeDetailItem.approvalStatus === 'pending'
                        ? 'fa-lock text-slate-500'
                        : 'fa-handshake text-birr-goldBright'
                    }`}
                  ></i>
                  <span>
                    {activeDetailItem.approvalStatus === 'pending'
                      ? 'ማረጋገጫ በመጠባበቅ ላይ'
                      : 'ለመግዛት ጥያቄ ላክ'}
                  </span>
                </button>
              </div>

              {(activeDetailItem.isUserPosted || isAgentUnlocked) && activeDetailItem.docId && (
                <button
                  type="button"
                  onClick={() =>
                    requestDeleteListing(
                      activeDetailItem,
                      isAgentUnlocked && !activeDetailItem.isUserPosted ? 'agent' : 'seller',
                    )
                  }
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-trash-can text-[11px]"></i>
                  <span>
                    {isAgentUnlocked && !activeDetailItem.isUserPosted
                      ? 'ይህን ልጥፍ ከገበያው አውርድ / ሰርዝ'
                      : 'በስህተት የተለጠፈ ከሆነ ሰርዝ'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: DIRECT BUY REQUEST MODAL (ለመግዛት ጠይቅ) */}
      {selectedItemForOrder && (
        <div
          id="order-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-item-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeOrderModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-birr-ink/50 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="bg-[#E7F5F9]/92 backdrop-blur-2xl w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-birr-gold/45 fade-in">
            <div className="birr-security-ribbon"></div>

            <div className="p-5">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-birr-forest/15 text-birr-forest border border-birr-forest/20 mb-1">
                    <i className="fa-solid fa-shield-check"></i> በደላላ የተጠበቀ ግብይት
                  </span>
                  <h3
                    id="modal-item-title"
                    className="text-lg font-extrabold text-birr-ink leading-snug"
                  >
                    {selectedItemForOrder.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closeOrderModal}
                  aria-label="ዝጋ"
                  className="w-8 h-8 rounded-full bg-white/80 border border-gray-200 text-birr-ink hover:bg-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <div className="bg-white/75 backdrop-blur-md border border-birr-gold/35 rounded-2xl p-3.5 mb-4 space-y-2">
                <div className="flex justify-between text-xs text-birr-ink/80">
                  <span>የተጠየቀ ዋጋ፦</span>
                  <span id="modal-item-price" className="font-extrabold text-birr-forest text-sm">
                    {formatBirr(selectedItemForOrder.price)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-birr-ink/80">
                  <span>የደላላ አገልግሎት ክፍያ (2%)፦</span>
                  <span id="modal-agent-fee" className="font-extrabold text-amber-800">
                    {formatBirr(Math.round(selectedItemForOrder.price * 0.02))}
                  </span>
                </div>
                <div className="border-t border-birr-ink/10 pt-2 flex items-start gap-2 text-[11px] text-birr-ink/75">
                  <i className="fa-solid fa-lock text-birr-forest mt-0.5"></i>
                  <span>
                    ስልክ ቁጥርዎ ለሻጩ በቀጥታ አይሰጥም። ደላላው ዕቃውን ካረጋገጠ በኋላ በአካል እንዲገናኙ ያደርጋል።
                  </span>
                </div>
              </div>

              <form onSubmit={submitBuyerOrder} className="space-y-3">
                <div>
                  <label htmlFor="buyer-name" className="block text-xs font-bold text-birr-ink mb-1">
                    የእርስዎ ስም (ለደላላው ብቻ የሚታይ) *
                  </label>
                  <input
                    type="text"
                    id="buyer-name"
                    required
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div>
                  <label
                    htmlFor="buyer-phone"
                    className="block text-xs font-bold text-birr-ink mb-1"
                  >
                    ስልክ ቁጥር (ሚስጥራዊነቱ የተጠበቀ) *
                  </label>
                  <input
                    type="tel"
                    id="buyer-phone"
                    required
                    value={buyerPhone}
                    onChange={(e) => setBuyerPhone(e.target.value)}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div>
                  <label htmlFor="buyer-note" className="block text-xs font-bold text-birr-ink mb-1">
                    ለደላላው የሚላክ መልዕክት / የመጎብኛ ቀን
                  </label>
                  <input
                    type="text"
                    id="buyer-note"
                    value={buyerNote}
                    onChange={(e) => setBuyerNote(e.target.value)}
                    placeholder="ለምሳሌ፡ ነገ ጠዋት በአካል ማየት እፈልጋለሁ"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div className="pt-1 flex gap-2.5">
                  <button
                    type="button"
                    onClick={closeOrderModal}
                    className="w-1/3 py-3 rounded-xl text-sm font-bold bg-white/80 border border-gray-200 text-birr-ink hover:bg-white transition-all cursor-pointer"
                  >
                    ይቅር
                  </button>
                  <button
                    type="submit"
                    className="w-2/3 py-3 rounded-xl text-sm font-extrabold bg-gradient-to-r from-birr-forest to-birr-sage hover:from-birr-ink hover:to-birr-forest text-white shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <i className="fa-solid fa-check-circle text-birr-goldBright"></i>
                    <span>ጥያቄውን ለደላላ ላክ</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CLEAN BUYER WISHLIST MODAL ("ፍላጎት ማስቀመጫ") */}
      {wishlistModalOpen && (
        <div
          id="wishlist-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wishlist-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeWishlistModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-birr-ink/50 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="bg-[#E7F5F9]/92 backdrop-blur-2xl w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-birr-gold/50 fade-in">
            <div className="birr-security-ribbon"></div>

            <div className="p-5">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-birr-gold/25 text-birr-ink border border-birr-gold/45 mb-1">
                    <i className="fa-solid fa-wand-magic-sparkles text-birr-forest"></i> ፍላጎት ማስቀመጫ
                  </span>
                  <h3
                    id="wishlist-modal-title"
                    className="text-lg font-extrabold text-birr-ink leading-snug"
                  >
                    የሚፈልጉትን ዕቃ ለደላሎች ይንገሩ
                  </h3>
                  <p className="text-xs text-birr-ink/75 mt-0.5">
                    ገበያ ውስጥ ያጡትን ዕቃ እዚህ ያስቀምጡ፤ ደላሎች ሲያገኙ ያሳውቁዎታል።
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeWishlistModal}
                  aria-label="ዝጋ"
                  className="w-8 h-8 rounded-full bg-white/80 border border-gray-200 text-birr-ink hover:bg-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form onSubmit={submitBuyerWish} className="space-y-3">
                <div>
                  <label
                    htmlFor="wish-category"
                    className="block text-xs font-bold text-birr-ink mb-1"
                  >
                    ምድብ *
                  </label>
                  <select
                    id="wish-category"
                    value={wishCategory}
                    onChange={(e) => setWishCategory(e.target.value as ItemCategory)}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  >
                    {ITEM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="wish-description"
                    className="block text-xs font-bold text-birr-ink mb-1"
                  >
                    ምን ይፈልጋሉ? *
                  </label>
                  <input
                    type="text"
                    id="wish-description"
                    required
                    value={wishDescription}
                    onChange={(e) => setWishDescription(e.target.value)}
                    placeholder="ለምሳሌ፦ ባለ 2 ክፍል ቤት ወይም ባጃጅ"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div>
                  <label
                    htmlFor="wish-budget"
                    className="block text-xs font-bold text-birr-ink mb-1"
                  >
                    የበጀት ግምት (በብር) *
                  </label>
                  <input
                    type="number"
                    id="wish-budget"
                    required
                    min={1}
                    value={wishBudget}
                    onChange={(e) => setWishBudget(e.target.value)}
                    placeholder="ለምሳሌ፡ 450000"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div>
                  <label htmlFor="wish-note" className="block text-xs font-bold text-birr-ink mb-1">
                    ተጨማሪ ማስታወሻ (አማራጭ)
                  </label>
                  <input
                    type="text"
                    id="wish-note"
                    value={wishNote}
                    onChange={(e) => setWishNote(e.target.value)}
                    placeholder="ለምሳሌ፡ አለታ ወንዶ መሀል ከተማ አካባቢ ቢሆን ይመረጣል"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                  />
                </div>

                <div className="pt-1 flex gap-2.5">
                  <button
                    type="button"
                    onClick={closeWishlistModal}
                    className="w-1/3 py-3 rounded-xl text-sm font-bold bg-white/80 border border-gray-200 text-birr-ink hover:bg-white transition-all cursor-pointer"
                  >
                    ይቅር
                  </button>
                  <button
                    type="submit"
                    className="w-2/3 py-3 rounded-xl text-sm font-extrabold bg-gradient-to-r from-birr-ink to-birr-forest text-white shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <i className="fa-solid fa-paper-plane text-birr-goldBright"></i>
                    <span>ፍላጎቴን አስቀምጥ</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: AGENT-ONLY ACCESS / LOGIN GATE */}
      {agentModalOpen && (
        <div
          id="agent-auth-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-auth-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAgentAccessModal();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-birr-ink/55 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="bg-[#E7F5F9]/92 backdrop-blur-2xl w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-birr-gold/50 fade-in">
            <div className="birr-security-ribbon"></div>

            <div className="p-5">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-birr-forest/15 text-birr-forest border border-birr-forest/25 mb-1">
                    <i className="fa-solid fa-shield-halved"></i> ለደላላ ብቻ
                  </span>
                  <h3
                    id="agent-auth-title"
                    className="text-lg font-extrabold text-birr-ink leading-snug"
                  >
                    {agentConfigured ? 'የደላላ መግቢያ' : 'የደላላ መለያ ይፍጠሩ'}
                  </h3>
                  <p className="text-xs text-birr-ink/75 mt-0.5">
                    {agentConfigured
                      ? 'የደላላ ክፍሉን ለመክፈት የግል የሚስጥር ኮድዎን ያስገቡ።'
                      : 'ይህ ክፍል ለተረጋገጡ ደላሎች ብቻ የተዘጋጀ ነው። ለመጀመር የግል ኮድዎን ያዘጋጁ።'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeAgentAccessModal}
                  aria-label="ዝጋ"
                  className="w-8 h-8 rounded-full bg-white/80 border border-gray-200 text-birr-ink hover:bg-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form onSubmit={handleAgentAuthSubmit} className="space-y-3">
                  {!agentConfigured && (
                    <div>
                      <label
                        htmlFor="agent-label-input"
                        className="block text-xs font-bold text-birr-ink mb-1"
                      >
                        የደላላ መለያ ስም *
                      </label>
                      <input
                        type="text"
                        id="agent-label-input"
                        required
                        value={agentInputLabel}
                        onChange={(e) => setAgentInputLabel(e.target.value)}
                        placeholder="ለምሳሌ፡ AW-04"
                        className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="agent-code-input"
                      className="block text-xs font-bold text-birr-ink mb-1"
                    >
                      የሚስጥር ኮድ {agentConfigured ? '*' : '(ቢያንስ 4 ቁጥር/ፊደል) *'}
                    </label>
                    <div className="relative">
                      <input
                        type={showAgentCode ? 'text' : 'password'}
                        id="agent-code-input"
                        required
                        autoFocus
                        autoComplete={agentConfigured ? 'current-password' : 'new-password'}
                        value={agentInputCode}
                        onChange={(e) => setAgentInputCode(e.target.value)}
                        placeholder="••••"
                        className="w-full glass-input rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAgentCode((prev) => !prev)}
                        aria-label={showAgentCode ? 'ኮዱን ደብቅ' : 'ኮዱን አሳይ'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-birr-ink/55 hover:text-birr-ink p-1 cursor-pointer"
                      >
                        <i className={`fa-solid ${showAgentCode ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                      </button>
                    </div>
                  </div>

                  {!agentConfigured && (
                    <div>
                      <label
                        htmlFor="agent-code-confirm"
                        className="block text-xs font-bold text-birr-ink mb-1"
                      >
                        የሚስጥር ኮዱን ያረጋግጡ *
                      </label>
                      <input
                        type={showAgentCode ? 'text' : 'password'}
                        id="agent-code-confirm"
                        required
                        autoComplete="new-password"
                        value={agentInputConfirmCode}
                        onChange={(e) => setAgentInputConfirmCode(e.target.value)}
                        placeholder="••••"
                        className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-birr-ink focus:outline-none focus:border-birr-forest"
                      />
                    </div>
                  )}

                  {agentAuthError && (
                    <p className="text-xs font-bold text-birr-crimson bg-birr-crimson/10 border border-birr-crimson/25 rounded-xl px-3 py-2">
                      {agentAuthError}
                    </p>
                  )}

                  <div className="pt-1 flex gap-2.5">
                    <button
                      type="button"
                      onClick={closeAgentAccessModal}
                      className="w-1/3 py-3 rounded-xl text-sm font-bold bg-white/80 border border-gray-200 text-birr-ink hover:bg-white transition-all cursor-pointer"
                    >
                      ይቅር
                    </button>
                    <button
                      type="submit"
                      disabled={isAgentSubmitting}
                      className="w-2/3 py-3 rounded-xl text-sm font-extrabold bg-gradient-to-r from-birr-ink to-birr-forest text-white shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <i
                        className={`fa-solid ${isAgentSubmitting ? 'fa-spinner fa-spin' : 'fa-key'} text-birr-goldBright`}
                      ></i>
                      <span>
                        {isAgentSubmitting
                          ? 'በመስራት ላይ...'
                          : agentConfigured
                            ? 'ግባ'
                            : 'አስቀምጥና ግባ'}
                      </span>
                    </button>
                  </div>
                </form>
            </div>
          </div>
        </div>
      )}
      {/* MODAL 4: IN-APP DELETE / TAKEDOWN CONFIRMATION */}
      {pendingDeleteListing && (
        <div
          id="delete-confirm-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-confirm-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isDeletingListing) setPendingDeleteListing(null);
          }}
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-birr-ink/60 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="bg-[#E7F5F9]/95 backdrop-blur-2xl w-full max-w-sm rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-rose-300 fade-in">
            <div className="p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-100 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-triangle-exclamation text-base"></i>
                </div>
                <div className="min-w-0">
                  <h3 id="delete-confirm-title" className="text-base font-extrabold text-birr-ink">
                    {pendingDeleteListing.actor === 'agent'
                      ? 'ልጥፉን ከገበያ ማውረድ ይፈልጋሉ?'
                      : 'ልጥፍዎን መሰረዝ ይፈልጋሉ?'}
                  </h3>
                  <p className="text-xs text-birr-ink/75 mt-1 leading-relaxed">
                    «{pendingDeleteListing.item.title}» ከገበያው ላይ በቋሚነት ይወርዳል።
                  </p>
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  disabled={isDeletingListing}
                  onClick={() => setPendingDeleteListing(null)}
                  className="w-1/2 py-3 rounded-xl text-xs font-extrabold bg-white/85 border border-gray-200 text-birr-ink hover:bg-white transition-all cursor-pointer"
                >
                  ይቅር
                </button>
                <button
                  type="button"
                  disabled={isDeletingListing}
                  onClick={() => void confirmDeleteListing()}
                  className="w-1/2 py-3 rounded-xl text-xs font-extrabold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <i
                    className={`fa-solid ${isDeletingListing ? 'fa-spinner fa-spin' : 'fa-trash-can'}`}
                  ></i>
                  <span>
                    {isDeletingListing
                      ? 'በመሰረዝ ላይ...'
                      : pendingDeleteListing.actor === 'agent'
                        ? 'አዎ፣ አውርድ'
                        : 'አዎ፣ ሰርዝ'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
