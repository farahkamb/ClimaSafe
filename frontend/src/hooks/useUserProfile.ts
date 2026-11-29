/**
 * useUserProfile.ts
 *
 * React hook that manages the user's Firestore profile.
 * - Automatically loads/creates the profile when a Firebase user signs in.
 * - Clears state immediately on sign-out or UID change.
 * - Respects syncEnabled flag.
 * - Provides real-time sync state to the UI.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuth } from "./useAuth";
import {
  initializeOrLoadUserProfile,
  updateUserProfile,
  type UserProfileData,
  type UserProfileUpdate,
  type UserSyncStatus,
} from "../services/firestoreUserService";
import { isFirebaseConfigured } from "../config/firebase";

export interface UseUserProfileResult {
  profile: UserProfileData | null;
  syncStatus: UserSyncStatus;
  updateProfile: (update: UserProfileUpdate) => Promise<void>;
  reload: () => Promise<void>;
}

export function useUserProfile(): UseUserProfileResult {
  const { user, isGuest, sessionRevision } = useAuth();
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [syncStatus, setSyncStatus] = useState<UserSyncStatus>({
    state: "idle",
    lastSyncedAt: null,
    error: null,
    isFromCache: false,
  });

  const isMountedRef = useRef(true);
  const loadingForUidRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const clearProfile = useCallback(() => {
    setProfile(null);
    setSyncStatus({
      state: "idle",
      lastSyncedAt: null,
      error: null,
      isFromCache: false,
    });
  }, []);

  const loadProfile = useCallback(
    async (uid: string, isAnonymous: boolean) => {
      if (!isFirebaseConfigured()) return;

      // Prevent concurrent loads for the same UID
      if (loadingForUidRef.current === uid) return;
      loadingForUidRef.current = uid;

      setSyncStatus((prev) => ({
        ...prev,
        state: "loading",
        error: null,
      }));

      try {
        const { profile: loaded, isFromCache } = await initializeOrLoadUserProfile({
          uid,
          isAnonymous,
          authProvider: isAnonymous ? "anonymous" : undefined,
        });

        if (!isMountedRef.current || loadingForUidRef.current !== uid) return;

        setProfile(loaded);
        setSyncStatus({
          state: isFromCache ? "cached" : "synced",
          lastSyncedAt: new Date().toISOString(),
          error: null,
          isFromCache,
        });
      } catch (err) {
        if (!isMountedRef.current || loadingForUidRef.current !== uid) return;
        setSyncStatus((prev) => ({
          ...prev,
          state: "error",
          error:
            err instanceof Error
              ? err.message
              : "Erreur de synchronisation du profil.",
        }));
      } finally {
        if (loadingForUidRef.current === uid) {
          loadingForUidRef.current = null;
        }
      }
    },
    [],
  );

  // React to auth state changes
  useEffect(() => {
    if (isGuest || !user) {
      clearProfile();
      return;
    }
    void loadProfile(user.uid, user.isAnonymous);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, sessionRevision, isGuest]);

  const updateProfileCallback = useCallback(
    async (update: UserProfileUpdate): Promise<void> => {
      if (!user?.uid) {
        throw new Error("Cannot update profile: no authenticated user.");
      }

      const uid = user.uid;

      setSyncStatus((prev) => ({ ...prev, state: "pending" }));
      try {
        await updateUserProfile(uid, update);

        if (!isMountedRef.current) return;

        // Apply the update locally to avoid a full reload
        setProfile((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            ...update,
            updatedAt: prev.updatedAt, // Will be replaced on next server load
          };
        });
        setSyncStatus((prev) => ({
          ...prev,
          state: "synced",
          lastSyncedAt: new Date().toISOString(),
          error: null,
        }));
      } catch (err) {
        if (!isMountedRef.current) return;
        setSyncStatus((prev) => ({
          ...prev,
          state: "error",
          error:
            err instanceof Error
              ? err.message
              : "Erreur lors de la mise à jour du profil.",
        }));
        throw err;
      }
    },
    [user?.uid],
  );

  const reload = useCallback(async (): Promise<void> => {
    if (!user?.uid || isGuest) return;
    await loadProfile(user.uid, user.isAnonymous);
  }, [user?.uid, user?.isAnonymous, isGuest, loadProfile]);

  return {
    profile,
    syncStatus,
    updateProfile: updateProfileCallback,
    reload,
  };
}
