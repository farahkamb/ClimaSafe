import type { AssistantLanguage } from "./ai";

export type AuthLanguage = AssistantLanguage;

export type AuthProviderKind =
  | "guest"
  | "anonymous"
  | "password"
  | "google.com"
  | "other";

export type AuthSessionMode = "guest" | "anonymous" | "authenticated";

export type AuthErrorCategory =
  | "VALIDATION_ERROR"
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_CONFLICT"
  | "PROVIDER_DISABLED"
  | "UNAUTHORIZED_DOMAIN"
  | "POPUP_CANCELLED"
  | "POPUP_BLOCKED"
  | "NETWORK_ERROR"
  | "RATE_LIMITED"
  | "CONFIGURATION_ERROR"
  | "REQUIRES_RECENT_LOGIN"
  | "UNKNOWN_ERROR";

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  providerId: AuthProviderKind;
  linkedProviders: AuthProviderKind[];
  createdAt: string | null;
  lastSignInAt: string | null;
}

export interface AuthErrorInfo {
  code: string;
  category: AuthErrorCategory;
  message: string;
  isAccountConflict: boolean;
}

export interface EmailPasswordCredentials {
  email: string;
  password: string;
  displayName?: string;
}

export interface AuthActionResult {
  user: AuthUserSummary;
  convertedFromAnonymous: boolean;
}
