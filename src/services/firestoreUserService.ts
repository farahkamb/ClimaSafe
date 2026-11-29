// Firestore User Service for ClimaSafe
// Handles user preferences storage, validation, and synchronization.

import { firestore } from '@/firebase'; // Adjust import according to project setup
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';

// Types for user preferences
export type ProfileType = 'traveler' | 'family' | 'farmer';
export type Language = 'fr' | 'en';
export type CitySlug =
  | 'rabat'
  | 'casablanca'
  | 'marrakech'
  | 'fes'
  | 'tangier'
  | 'agadir'
  | 'ifrane'
  | 'oujda'
  | 'errachidia'
  | 'laayoune';

export interface UserPreferences {
  uid: string;
  isAnonymous: boolean;
  authProvider: string; // e.g. 'password', 'google.com', 'anonymous'
  displayName?: string;
  defaultProfile: ProfileType;
  preferredLanguage: Language;
  defaultCitySlug: CitySlug;
  favoriteCities: CitySlug[]; // max 10, unique, canonical values
  syncEnabled: boolean;
  schemaVersion: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// Helper validation functions
function isValidProfile(p: any): p is ProfileType {
  return ['traveler', 'family', 'farmer'].includes(p);
}
function isValidLanguage(l: any): l is Language {
  return ['fr', 'en'].includes(l);
}
function isValidCitySlug(c: any): c is CitySlug {
  return [
    'rabat',
    'casablanca',
    'marrakech',
    'fes',
    'tangier',
    'agadir',
    'ifrane',
    'oujda',
    'errachidia',
    'laayoune',
  ].includes(c);
}

function validatePreferences(prefs: Partial<UserPreferences>, isCreation = false): void {
  if (isCreation) {
    // Required fields for new profile
    const required = [
      'uid',
      'isAnonymous',
      'authProvider',
      'defaultProfile',
      'preferredLanguage',
      'defaultCitySlug',
      'favoriteCities',
      'syncEnabled',
      'schemaVersion',
    ];
    for (const key of required) {
      if (!(key in prefs)) {
        throw new Error(`Missing required field ${key}`);
      }
    }
  }

  if (prefs.defaultProfile && !isValidProfile(prefs.defaultProfile)) {
    throw new Error('Invalid defaultProfile');
  }
  if (prefs.preferredLanguage && !isValidLanguage(prefs.preferredLanguage)) {
    throw new Error('Invalid preferredLanguage');
  }
  if (prefs.defaultCitySlug && !isValidCitySlug(prefs.defaultCitySlug)) {
    throw new Error('Invalid defaultCitySlug');
  }
  if (prefs.favoriteCities) {
    if (!Array.isArray(prefs.favoriteCities)) {
      throw new Error('favoriteCities must be an array');
    }
    const unique = new Set(prefs.favoriteCities);
    if (unique.size !== prefs.favoriteCities.length) {
      throw new Error('Duplicate cities in favoriteCities');
    }
    if (prefs.favoriteCities.length > 10) {
      throw new Error('favoriteCities exceeds maximum of 10');
    }
    for (const city of prefs.favoriteCities) {
      if (!isValidCitySlug(city)) {
        throw new Error(`Invalid city slug in favoriteCities: ${city}`);
      }
    }
  }
}

export class FirestoreUserService {
  private readonly collectionPath = 'users';

  private docRef(uid: string) {
    return doc(firestore, this.collectionPath, uid);
  }

  /** Load user preferences from Firestore (cached reads are handled by the SDK). */
  async getPreferences(uid: string): Promise<UserPreferences | null> {
    try {
      const snap = await getDoc(this.docRef(uid));
      if (!snap.exists()) return null;
      const data = snap.data() as Partial<UserPreferences>;
      // Cast timestamps (they are already Timestamp objects from SDK)
      return data as UserPreferences;
    } catch (e) {
      console.error('Failed to load user preferences', e);
      throw e;
    }
  }

  /** Create an initial profile when none exists. */
  async createInitialProfile(prefs: Omit<UserPreferences, 'createdAt' | 'updatedAt'>): Promise<void> {
    validatePreferences(prefs, true);
    const now = serverTimestamp();
    const payload: any = {
      ...prefs,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(this.docRef(prefs.uid), payload);
  }

  /** Partially update preferences – only provided fields are written. */
  async updatePreferences(uid: string, updates: Partial<UserPreferences>): Promise<void> {
    // Ensure we never overwrite risk levels or other protected fields.
    const allowedKeys = [
      'displayName',
      'defaultProfile',
      'preferredLanguage',
      'defaultCitySlug',
      'favoriteCities',
      'syncEnabled',
    ];
    const filtered: any = {};
    for (const key of allowedKeys) {
      if (key in updates) {
        // @ts-ignore – dynamic key assignment
        filtered[key] = (updates as any)[key];
      }
    }
    if (Object.keys(filtered).length === 0) return; // nothing to do
    validatePreferences(filtered);
    filtered.updatedAt = serverTimestamp();
    await updateDoc(this.docRef(uid), filtered);
  }

  /** Helper to enable/disable synchronization. */
  async setSyncEnabled(uid: string, enabled: boolean): Promise<void> {
    await updateDoc(this.docRef(uid), { syncEnabled: enabled, updatedAt: serverTimestamp() });
  }
}

export const firestoreUserService = new FirestoreUserService();
