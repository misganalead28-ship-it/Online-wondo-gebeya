export type Role = 'buyer' | 'seller' | 'agent';

export type Category = 'ሁሉም' | 'ቤት/መሬት' | 'ተሽከርካሪ' | 'ያገለገሉ ዕቃዎች' | 'ሌሎች';

export type ItemCategory = Exclude<Category, 'ሁሉም'>;

export type BottomTab = 'market' | 'orders';

export type AgentSubTab = 'listings' | 'deals' | 'wishes';

export type ApprovalStatus = 'pending' | 'approved' | 'sold';

export type OrderStatus = 'pending' | 'verified';

export type WishStatus = 'pending' | 'matched';

export interface Listing {
  id: number;
  docId?: string;
  title: string;
  price: number;
  category: ItemCategory;
  location: string;
  emoji: string;
  condition: string;
  specs: string;
  description: string;
  sellerCode: string;
  isUserPosted: boolean;
  approvalStatus?: ApprovalStatus;
}

export interface BrokerListing extends Listing {
  docId: string;
  sellerPhone: string;
}

export interface Order {
  orderId: string;
  itemId: number;
  listingDocId?: string;
  itemTitle: string;
  price: number;
  commission: number;
  location: string;
  buyerName: string;
  buyerPhone: string;
  note: string;
  status: OrderStatus;
  timestamp: string;
}

export interface BuyerWish {
  wishId: string;
  category: ItemCategory;
  description: string;
  budget: number;
  note: string;
  buyerName: string;
  buyerPhone: string;
  status: WishStatus;
  agentReply: string;
  timestamp: string;
}

export interface ToastState {
  visible: boolean;
  message: string;
  isGold: boolean;
}
