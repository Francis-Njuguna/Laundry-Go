import { OrderStatus } from "./orderStatus";

// ─── Roles ──────────────────────────────────────────────────────────────────
export type UserRole = "customer" | "owner" | "rider" | "admin";

// ─── GeoJSON Point ──────────────────────────────────────────────────────────
export interface GeoPoint {
  type: "Point";
  coordinates: [number, number]; // [longitude, latitude]
}

// ─── User ────────────────────────────────────────────────────────────────────
export interface IUser {
  _id: string;
  role: UserRole;
  name: string;
  phone: string;
  email: string;
  createdAt: string;
}

// ─── Shop ────────────────────────────────────────────────────────────────────
export interface IService {
  name: string;
  price: number;          // in smallest currency unit (e.g. cents / KES)
  estTurnaroundMins: number;
}

export interface IShop {
  _id: string;
  ownerId: string;
  name: string;
  address: string;
  location: GeoPoint;
  services: IService[];
  hours: {
    open: string;   // "08:00"
    close: string;  // "20:00"
  };
  rating: number;
  createdAt: string;
}

// ─── Rider ───────────────────────────────────────────────────────────────────
export interface IRider {
  _id: string;
  userId: string;
  vehicleType: "bicycle" | "motorbike" | "car";
  isOnline: boolean;
  currentLocation: GeoPoint;
}

// ─── Order ───────────────────────────────────────────────────────────────────
export interface IOrderItem {
  type: string;    // e.g. "shirt", "trouser", "duvet"
  qty: number;
  notes?: string;
}

export interface IStatusHistoryEntry {
  status: OrderStatus;
  changedBy: string;   // userId
  timestamp: string;
}

export interface IOrder {
  _id: string;
  customerId: string;
  shopId: string;
  riderId?: string;
  status: OrderStatus;
  items: IOrderItem[];
  pickup: {
    address: string;
    location: GeoPoint;
    windowStart?: string;
    windowEnd?: string;
    specialInstructions?: string;
  };
  dropoff: {
    address: string;
    location: GeoPoint;
  };
  price: number;
  paymentStatus: "pending" | "paid" | "failed" | "refunded";
  paymentMethod: "card" | "mobile_money" | "cash";
  statusHistory: IStatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

// ─── Payment ─────────────────────────────────────────────────────────────────
export interface IPayment {
  _id: string;
  orderId: string;
  amount: number;
  method: "card" | "mobile_money" | "cash";
  status: "pending" | "paid" | "failed" | "refunded";
  createdAt: string;
}

// ─── Review ──────────────────────────────────────────────────────────────────
export interface IReview {
  _id: string;
  orderId: string;
  customerId: string;
  shopId: string;
  rating: number;   // 1-5
  comment?: string;
  createdAt: string;
}

// ─── API Response wrappers ───────────────────────────────────────────────────
export interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface ApiError {
  success: false;
  message: string;
  errors?: Record<string, string>;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

// ─── Auth ────────────────────────────────────────────────────────────────────
export interface AuthTokenPayload {
  userId: string;
  role: UserRole;
}

export interface LoginResponse {
  token: string;
  user: IUser;
}

// ─── Socket.io events ────────────────────────────────────────────────────────
export interface ServerToClientEvents {
  "order:statusUpdated": (payload: { orderId: string; status: OrderStatus }) => void;
  "order:newRequest": (payload: { order: IOrder }) => void;
  "rider:locationUpdated": (payload: { riderId: string; location: GeoPoint }) => void;
  "order:riderAssigned": (payload: { orderId: string; riderId: string }) => void;
}

export interface ClientToServerEvents {
  "rider:updateLocation": (payload: { location: GeoPoint }) => void;
  "order:join": (payload: { orderId: string }) => void;
  "order:leave": (payload: { orderId: string }) => void;
  "shop:join": (payload: { shopId: string }) => void;
}
