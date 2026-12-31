import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { CATEGORY_EMOJIS, INITIAL_LISTINGS } from '../data';
import type { ApprovalStatus, BrokerListing, BuyerWish, ItemCategory, Listing, Order } from '../types';
import { db, getGuestId, handleFirestoreError, OperationType } from './firebase';

const LISTINGS_COLLECTION = 'listings';
const LISTING_CONTACTS_COLLECTION = 'listing_contacts';
const ORDERS_COLLECTION = 'orders';
const WISHES_COLLECTION = 'buyer_wishes';
const BROKERS_COLLECTION = 'brokers';

const DEFAULT_BROKER_REPLY =
  'የሚፈልጉት ዓይነት ዕቃ አለታ ወንዶ ውስጥ ተገኝቷል! በአካል ለማየት ደላላውን ያግኙ (0911959146/0915866263)።';

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeCategory(raw: unknown): ItemCategory {
  if (raw === 'ቤት' || raw === 'ቤት/መሬት') return 'ቤት/መሬት';
  if (raw === 'ተሽከርካሪ' || raw === 'ያገለገሉ ዕቃዎች' || raw === 'ሌሎች') return raw;
  return 'ሌሎች';
}

function normalizeApprovalStatus(raw: unknown): ApprovalStatus {
  if (raw === 'pending' || raw === 'approved' || raw === 'sold') return raw;
  return 'approved';
}

function makeCode(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const num = 1000 + (arr[0] % 9000);
    return `${prefix}-${num}`;
  }
  const num = 1000 + Math.floor(Math.random() * 9000);
  return `${prefix}-${num}`;
}

function makeShortTag(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return 100 + (arr[0] % 900);
  }
  return 100 + Math.floor(Math.random() * 900);
}

function formatEthTimestamp(ts: unknown): string {
  let date: Date;
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as Timestamp).toDate === 'function') {
    date = (ts as Timestamp).toDate();
  } else {
    date = new Date();
  }
  try {
    return new Intl.DateTimeFormat('am-ET', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPasscode(passcode: string, existingSaltHex?: string): Promise<{
  hashHex: string;
  saltHex: string;
}> {
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength,
  ) as ArrayBuffer;
  const saltHex = bytesToHex(saltBytes);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
    saltHex,
  };
}

export function getAmharicFirestoreError(error: unknown, fallback: string): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

  if (code === 'permission-denied' || msg.includes('missing or insufficient permissions')) {
    return 'የ Firebase Firestore ፈቃድ (Rules) አልተከፈተም። እባክዎ የfirestore.rules ፋይሉን Firebase Console ላይ Publish ያድርጉ።';
  }
  if (
    code === 'not-found' ||
    code === 'failed-precondition' ||
    msg.includes('database (default) does not exist')
  ) {
    return 'በ Firebase Console ውስጥ Firestore Database ገና አልተፈጠረም። እባክዎ Create Database ይጫኑ።';
  }
  if (code === 'resource-exhausted' || msg.includes('quota exceeded')) {
    return 'የዕለቱ የነፃ ዳታቤዝ ገደብ (Quota) አልቋል። ነገ እንደገና ይሞክሩ።';
  }
  if (code === 'unavailable' || msg.includes('offline') || msg.includes('network')) {
    return 'የኢንተርኔት ግንኙነት የለም ወይም ዳታቤዙ አልተገኘም። እባክዎ እንደገና ይሞክሩ።';
  }
  return fallback;
}

export function isAlreadyConfiguredError(error: unknown): boolean {
  return error instanceof Error && error.message === 'BROKER_ALREADY_CONFIGURED';
}

export function isBrokerNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.message === 'BROKER_NOT_FOUND';
}

export function isInvalidPasscodeError(error: unknown): boolean {
  return error instanceof Error && error.message === 'INVALID_PASSCODE';
}

export function isListingNotApprovedError(error: unknown): boolean {
  return error instanceof Error && error.message === 'LISTING_NOT_APPROVED';
}

function mapDocToListing(docId: string, data: Record<string, unknown>, guestId: string): Listing {
  return {
    id: Number(data.numericId) || Date.now(),
    docId,
    title: String(data.title ?? ''),
    price: Number(data.price) || 0,
    category: normalizeCategory(data.category),
    location: String(data.location ?? ''),
    emoji: String(data.emoji ?? '📦'),
    condition: String(data.condition ?? ''),
    specs: String(data.specs ?? ''),
    description: String(data.description ?? ''),
    sellerCode: String(data.sellerCode ?? ''),
    isUserPosted: Boolean(guestId && data.ownerGuestId === guestId),
    approvalStatus: normalizeApprovalStatus(data.approvalStatus),
  };
}

export async function fetchListings(): Promise<Listing[]> {
  const guestId = getGuestId();
  try {
    const q = query(
      collection(db, LISTINGS_COLLECTION),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    const remoteListings: Listing[] = snap.docs
      .map((d) => mapDocToListing(d.id, d.data(), guestId))
      .filter((item) => item.approvalStatus !== 'sold');

    // Keep the 8 bundled Blue Emerald showcase listings below user-posted items
    // so the market stays populated without auto-seeding writes on mount.
    const existingIds = new Set(remoteListings.map((item) => item.id));
    const fallbackSamples = INITIAL_LISTINGS.filter((item) => !existingIds.has(item.id)).map(
      (item) => ({ ...item, approvalStatus: item.approvalStatus ?? 'approved' }),
    );
    return [...remoteListings, ...fallbackSamples];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LISTINGS_COLLECTION);
  }
}

export async function createListingInFirestore(input: {
  category: ItemCategory;
  price: number;
  title: string;
  location: string;
  sellerPhone: string;
  description: string;
}): Promise<Listing> {
  const guestId = getGuestId();
  const numericId = Date.now();
  const docId = `lst_${numericId}_${makeShortTag()}`;
  const title = sanitizeText(input.title, 120);
  const location = sanitizeText(input.location, 60);
  const description =
    sanitizeText(input.description, 1000) || 'በጥሩ ሁኔታ ላይ የሚገኝ፣ በደላላ በኩል ለሽያጭ የቀረበ።';
  const sellerPhone = sanitizeText(input.sellerPhone, 30);
  const price = Math.max(1, Math.round(Number(input.price)));
  const emoji = CATEGORY_EMOJIS[input.category] || '📦';
  const condition = 'በሻጭ የቀረበ • በደላላ የሚረጋገጥ';
  const specs = location ? `${input.category} • ${location}` : input.category;
  const sellerCode = `ሻጭ #AW-${makeShortTag()} (ማንነቱ ስውር)`;

  try {
    await setDoc(doc(db, LISTINGS_COLLECTION, docId), {
      numericId,
      ownerGuestId: guestId,
      title,
      price,
      category: input.category,
      location,
      emoji,
      condition,
      specs,
      description,
      sellerCode,
      approvalStatus: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${LISTINGS_COLLECTION}/${docId}`);
  }

  // Store seller phone separately from public listing catalog (accessible to broker)
  if (sellerPhone) {
    try {
      await setDoc(doc(db, LISTING_CONTACTS_COLLECTION, docId), {
        ownerGuestId: guestId,
        sellerPhone,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      console.warn('Could not save private seller contact:', error);
    }
  }

  return {
    id: numericId,
    docId,
    title,
    price,
    category: input.category,
    location,
    emoji,
    condition,
    specs,
    description,
    sellerCode,
    isUserPosted: true,
    approvalStatus: 'pending',
  };
}

export async function approveListingInFirestore(docId: string): Promise<void> {
  try {
    await updateDoc(doc(db, LISTINGS_COLLECTION, docId), {
      approvalStatus: 'approved',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${LISTINGS_COLLECTION}/${docId}`);
  }
}

export async function markListingSoldInFirestore(
  listingDocId: string | undefined,
  itemId: number,
): Promise<string | null> {
  try {
    if (listingDocId) {
      await updateDoc(doc(db, LISTINGS_COLLECTION, listingDocId), {
        approvalStatus: 'sold',
      });
      return listingDocId;
    }
    const q = query(
      collection(db, LISTINGS_COLLECTION),
      where('numericId', '==', itemId),
      limit(1),
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return null;
    }
    const matchedDoc = snap.docs[0];
    await updateDoc(doc(db, LISTINGS_COLLECTION, matchedDoc.id), {
      approvalStatus: 'sold',
    });
    return matchedDoc.id;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      listingDocId ? `${LISTINGS_COLLECTION}/${listingDocId}` : LISTINGS_COLLECTION,
    );
  }
}

export async function deleteListingInFirestore(docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, LISTINGS_COLLECTION, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${LISTINGS_COLLECTION}/${docId}`);
  }
  try {
    await deleteDoc(doc(db, LISTING_CONTACTS_COLLECTION, docId));
  } catch (error) {
    console.warn('Could not clean up seller contact doc:', error);
  }
}

export async function fetchBuyerOrders(): Promise<Order[]> {
  const guestId = getGuestId();
  if (!guestId) return [];
  try {
    const q = query(
      collection(db, ORDERS_COLLECTION),
      where('buyerGuestId', '==', guestId),
      limit(50),
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      const sortMs =
        data.createdAt && typeof (data.createdAt as Timestamp).toMillis === 'function'
          ? (data.createdAt as Timestamp).toMillis()
          : 0;
      return {
        sortMs,
        order: {
          orderId: String(data.orderCode ?? d.id),
          itemId: Number(data.itemId) || 0,
          listingDocId: typeof data.listingDocId === 'string' && data.listingDocId ? data.listingDocId : undefined,
          itemTitle: String(data.itemTitle ?? ''),
          price: Number(data.price) || 0,
          commission: Number(data.commission) || 0,
          location: String(data.location ?? ''),
          buyerName: String(data.buyerName ?? ''),
          buyerPhone: String(data.buyerPhone ?? ''),
          note: String(data.note ?? ''),
          status: data.status === 'verified' ? 'verified' : 'pending',
          timestamp: formatEthTimestamp(data.createdAt),
        } as Order,
      };
    });
    return rows.sort((a, b) => b.sortMs - a.sortMs).map((r) => r.order);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ORDERS_COLLECTION);
  }
}

export async function createOrderInFirestore(input: {
  item: Listing;
  kind: 'order' | 'inquiry';
  buyerName: string;
  buyerPhone: string;
  note: string;
}): Promise<Order> {
  if (input.kind === 'order' && input.item.approvalStatus === 'pending') {
    throw new Error('LISTING_NOT_APPROVED');
  }

  const guestId = getGuestId();
  const orderCode = makeCode(input.kind === 'inquiry' ? 'INQ' : 'ORD');
  const price = Math.max(1, Math.round(Number(input.item.price)));
  const commission = Math.round(price * 0.02);
  const buyerName = sanitizeText(input.buyerName, 80) || 'ገዢ';
  const buyerPhone = sanitizeText(input.buyerPhone, 30) || 'በስልክ ያግኙኝ';
  const note = sanitizeText(input.note, 500) || 'በአካል ለማየት እና ለመደራደር ዝግጁ ነኝ';
  const itemTitle = sanitizeText(input.item.title, 120);
  const location = sanitizeText(input.item.location, 60);
  const listingDocId = sanitizeText(input.item.docId ?? '', 80);

  try {
    await setDoc(doc(db, ORDERS_COLLECTION, orderCode), {
      orderCode,
      buyerGuestId: guestId,
      itemId: input.item.id,
      listingDocId,
      itemTitle,
      price,
      commission,
      location,
      buyerName,
      buyerPhone,
      note,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    return {
      orderId: orderCode,
      itemId: input.item.id,
      listingDocId: listingDocId || undefined,
      itemTitle,
      price,
      commission,
      location,
      buyerName,
      buyerPhone,
      note,
      status: 'pending',
      timestamp: formatEthTimestamp(null),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${ORDERS_COLLECTION}/${orderCode}`);
  }
}

export async function fetchBuyerWishes(): Promise<BuyerWish[]> {
  const guestId = getGuestId();
  if (!guestId) return [];
  try {
    const q = query(
      collection(db, WISHES_COLLECTION),
      where('buyerGuestId', '==', guestId),
      limit(50),
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      const sortMs =
        data.createdAt && typeof (data.createdAt as Timestamp).toMillis === 'function'
          ? (data.createdAt as Timestamp).toMillis()
          : 0;
      return {
        sortMs,
        wish: {
          wishId: String(data.wishCode ?? d.id),
          category: normalizeCategory(data.category),
          description: String(data.description ?? ''),
          budget: Number(data.budget) || 0,
          note: String(data.note ?? ''),
          buyerName: String(data.buyerName ?? ''),
          buyerPhone: String(data.buyerPhone ?? ''),
          status: data.status === 'matched' ? 'matched' : 'pending',
          agentReply: String(data.agentReply ?? ''),
          timestamp: formatEthTimestamp(data.createdAt),
        } as BuyerWish,
      };
    });
    return rows.sort((a, b) => b.sortMs - a.sortMs).map((r) => r.wish);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WISHES_COLLECTION);
  }
}

export async function createWishInFirestore(input: {
  category: ItemCategory;
  description: string;
  budget: number;
  note: string;
  buyerName: string;
  buyerPhone: string;
}): Promise<BuyerWish> {
  const guestId = getGuestId();
  const wishCode = makeCode('WSH');
  const description = sanitizeText(input.description, 240);
  const budget = Math.max(1, Math.round(Number(input.budget)));
  const note = sanitizeText(input.note, 400);
  const buyerName = sanitizeText(input.buyerName, 80) || 'ገዢ';
  const buyerPhone = sanitizeText(input.buyerPhone, 30) || 'በስልክ ያግኙኝ';

  try {
    await setDoc(doc(db, WISHES_COLLECTION, wishCode), {
      wishCode,
      buyerGuestId: guestId,
      category: input.category,
      description,
      budget,
      note,
      buyerName,
      buyerPhone,
      status: 'pending',
      agentReply: '',
      createdAt: serverTimestamp(),
    });
    return {
      wishId: wishCode,
      category: input.category,
      description,
      budget,
      note,
      buyerName,
      buyerPhone,
      status: 'pending',
      agentReply: '',
      timestamp: formatEthTimestamp(null),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${WISHES_COLLECTION}/${wishCode}`);
  }
}

export async function fetchBrokerStatus(): Promise<{ configured: boolean; label: string | null }> {
  const guestId = getGuestId();
  if (!guestId) return { configured: false, label: null };
  try {
    const snap = await getDoc(doc(db, BROKERS_COLLECTION, guestId));
    if (!snap.exists()) {
      return { configured: false, label: null };
    }
    const data = snap.data();
    return {
      configured: true,
      label: typeof data.label === 'string' && data.label ? data.label : 'AW-04',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${BROKERS_COLLECTION}/${guestId}`);
  }
}

export async function setupBrokerAccount(input: {
  label: string;
  passcode: string;
}): Promise<{ label: string }> {
  const guestId = getGuestId();
  const ref = doc(db, BROKERS_COLLECTION, guestId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      throw new Error('BROKER_ALREADY_CONFIGURED');
    }
    const cleanLabel = sanitizeText(input.label, 24).replace(/^#/, '') || 'AW-04';
    const { hashHex, saltHex } = await hashPasscode(input.passcode);
    await setDoc(ref, {
      ownerGuestId: guestId,
      label: cleanLabel,
      passcodeHash: hashHex,
      salt: saltHex,
      createdAt: serverTimestamp(),
    });
    return { label: cleanLabel };
  } catch (error) {
    if (isAlreadyConfiguredError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `${BROKERS_COLLECTION}/${guestId}`);
  }
}

export async function verifyBrokerPasscode(passcode: string): Promise<{ label: string }> {
  const guestId = getGuestId();
  const ref = doc(db, BROKERS_COLLECTION, guestId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('BROKER_NOT_FOUND');
    }
    const data = snap.data();
    const storedHash = typeof data.passcodeHash === 'string' ? data.passcodeHash : '';
    const storedSalt = typeof data.salt === 'string' ? data.salt : '';
    if (!storedHash || !storedSalt) {
      throw new Error('INVALID_PASSCODE');
    }
    const { hashHex } = await hashPasscode(passcode, storedSalt);
    if (!timingSafeEqualHex(hashHex, storedHash)) {
      throw new Error('INVALID_PASSCODE');
    }
    return {
      label: typeof data.label === 'string' && data.label ? data.label : 'AW-04',
    };
  } catch (error) {
    if (isBrokerNotFoundError(error) || isInvalidPasscodeError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `${BROKERS_COLLECTION}/${guestId}`);
  }
}

export async function fetchBrokerListings(): Promise<BrokerListing[]> {
  const guestId = getGuestId();
  try {
    const snap = await getDocs(
      query(collection(db, LISTINGS_COLLECTION), orderBy('createdAt', 'desc'), limit(100)),
    );
    const activeListings = snap.docs
      .map((d) => ({ docId: d.id, listing: mapDocToListing(d.id, d.data(), guestId) }))
      .filter(({ listing }) => listing.approvalStatus !== 'sold');

    const contactResults = await Promise.allSettled(
      activeListings.map(({ docId }) => getDoc(doc(db, LISTING_CONTACTS_COLLECTION, docId))),
    );

    const enriched: BrokerListing[] = activeListings.map(({ docId, listing }, idx) => {
      const contactRes = contactResults[idx];
      let sellerPhone = '';
      if (contactRes && contactRes.status === 'fulfilled' && contactRes.value.exists()) {
        const contactData = contactRes.value.data();
        sellerPhone = typeof contactData.sellerPhone === 'string' ? contactData.sellerPhone : '';
      }
      return {
        ...listing,
        docId,
        sellerPhone,
      };
    });

    // Show pending listings awaiting broker approval first
    return enriched.sort((a, b) => {
      const aPending = a.approvalStatus === 'pending' ? 0 : 1;
      const bPending = b.approvalStatus === 'pending' ? 0 : 1;
      return aPending - bPending;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LISTINGS_COLLECTION);
  }
}

export async function fetchBrokerQueue(): Promise<{
  orders: Order[];
  wishes: BuyerWish[];
  listings: BrokerListing[];
}> {
  try {
    const [ordersSnap, wishesSnap, listingsList] = await Promise.all([
      getDocs(query(collection(db, ORDERS_COLLECTION), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, WISHES_COLLECTION), orderBy('createdAt', 'desc'), limit(100))),
      fetchBrokerListings(),
    ]);

    const ordersList: Order[] = ordersSnap.docs.map((d) => {
      const data = d.data();
      return {
        orderId: String(data.orderCode ?? d.id),
        itemId: Number(data.itemId) || 0,
        listingDocId:
          typeof data.listingDocId === 'string' && data.listingDocId ? data.listingDocId : undefined,
        itemTitle: String(data.itemTitle ?? ''),
        price: Number(data.price) || 0,
        commission: Number(data.commission) || 0,
        location: String(data.location ?? ''),
        buyerName: String(data.buyerName ?? ''),
        buyerPhone: String(data.buyerPhone ?? ''),
        note: String(data.note ?? ''),
        status: data.status === 'verified' ? 'verified' : 'pending',
        timestamp: formatEthTimestamp(data.createdAt),
      };
    });

    const wishesList: BuyerWish[] = wishesSnap.docs.map((d) => {
      const data = d.data();
      return {
        wishId: String(data.wishCode ?? d.id),
        category: normalizeCategory(data.category),
        description: String(data.description ?? ''),
        budget: Number(data.budget) || 0,
        note: String(data.note ?? ''),
        buyerName: String(data.buyerName ?? ''),
        buyerPhone: String(data.buyerPhone ?? ''),
        status: data.status === 'matched' ? 'matched' : 'pending',
        agentReply: String(data.agentReply ?? ''),
        timestamp: formatEthTimestamp(data.createdAt),
      };
    });

    return { orders: ordersList, wishes: wishesList, listings: listingsList };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${ORDERS_COLLECTION}/${WISHES_COLLECTION}`);
  }
}

export async function verifyOrderInFirestore(orderCode: string): Promise<void> {
  try {
    await updateDoc(doc(db, ORDERS_COLLECTION, orderCode), {
      status: 'verified',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ORDERS_COLLECTION}/${orderCode}`);
  }
}

export async function matchWishInFirestore(
  wishCode: string,
  agentReply = DEFAULT_BROKER_REPLY,
): Promise<string> {
  const reply = sanitizeText(agentReply, 400) || DEFAULT_BROKER_REPLY;
  try {
    await updateDoc(doc(db, WISHES_COLLECTION, wishCode), {
      status: 'matched',
      agentReply: reply,
    });
    return reply;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${WISHES_COLLECTION}/${wishCode}`);
  }
}
