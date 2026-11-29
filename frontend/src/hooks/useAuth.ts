import { useContext } from "react";
import { AuthContext, type AuthContextValue } from "../contexts/AuthContext";

/**
 * Access the global ClimaSafe authentication context inside <AuthProvider>.
 */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}

/**
 * Optional auth accessor for shared chrome components that may render standalone in tests.
 */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
