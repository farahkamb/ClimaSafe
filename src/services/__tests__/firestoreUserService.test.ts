import { firestoreUserService, UserPreferences } from '../firestoreUserService';
import { firestore } from '@/firebase';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';

// Mock Firestore (you would configure a test emulator in real tests)

describe('FirestoreUserService', () => {
  const uid = 'testUid123';
  const initialPrefs: Omit<UserPreferences, 'createdAt' | 'updatedAt'> = {
    uid,
    isAnonymous: false,
    authProvider: 'password',
    displayName: 'Test User',
    defaultProfile: 'traveler',
    preferredLanguage: 'en',
    defaultCitySlug: 'rabat',
    favoriteCities: ['rabat', 'casablanca'],
    syncEnabled: true,
    schemaVersion: 1,
  } as any;

  afterAll(async () => {
    // Cleanup test document
    await deleteDoc(doc(firestore, 'users', uid));
  });

  test('creates initial profile', async () => {
    await firestoreUserService.createInitialProfile(initialPrefs);
    const loaded = await firestoreUserService.getPreferences(uid);
    expect(loaded).not.toBeNull();
    expect(loaded?.uid).toBe(uid);
    expect(loaded?.defaultProfile).toBe('traveler');
  });

  test('partial update preserves other fields', async () => {
    await firestoreUserService.updatePreferences(uid, { preferredLanguage: 'fr' });
    const loaded = await firestoreUserService.getPreferences(uid);
    expect(loaded?.preferredLanguage).toBe('fr');
    expect(loaded?.defaultProfile).toBe('traveler'); // unchanged
  });
});
