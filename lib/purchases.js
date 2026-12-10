import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { ensureSession } from './auth';

// RevenueCat entitlement that unlocks Pro. Must match the entitlement ID in the RevenueCat dashboard.
export const ENTITLEMENT = 'pro';
export const FREE_WORKOUTS_PER_WEEK = 3;

const IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;

// The paywall only runs in the iOS app, and only once the RevenueCat key is set.
// Without the key, everything stays free (same as 1.0).
export const paywallEnabled = Platform.OS === 'ios' && !!IOS_KEY;

let configured = false;
let currentUserId = null;
let pending = null;

// Configure RevenueCat with the Supabase user ID, so the server can check Pro status by the same ID.
export function initPurchases() {
  if (!paywallEnabled) return Promise.resolve(false);
  if (pending) return pending;
  pending = (async () => {
    const session = await ensureSession();
    const uid = session?.user?.id || null;
    if (!configured) {
      Purchases.configure({ apiKey: IOS_KEY, appUserID: uid });
      configured = true;
      currentUserId = uid;
    } else if (uid && uid !== currentUserId) {
      // A new anonymous user (e.g. after "Delete my data")
      await Purchases.logIn(uid);
      currentUserId = uid;
    }
    return true;
  })()
    .catch((e) => {
      console.log('Purchases init failed:', e);
      return false;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

const hasPro = (info) => !!info?.entitlements?.active?.[ENTITLEMENT];

export async function isPro() {
  if (!(await initPurchases())) return false;
  try {
    return hasPro(await Purchases.getCustomerInfo());
  } catch (e) {
    console.log('Customer info failed:', e);
    return false;
  }
}

// Packages (Monthly, Annual) from the current RevenueCat offering
export async function getPackages() {
  if (!(await initPurchases())) return [];
  const offerings = await Purchases.getOfferings();
  return offerings?.current?.availablePackages || [];
}

// Returns true if the user now has Pro, false if they cancelled.
export async function buyPackage(pkg) {
  await initPurchases();
  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return hasPro(customerInfo);
  } catch (e) {
    if (e?.userCancelled) return false;
    throw e;
  }
}

export async function restorePurchases() {
  await initPurchases();
  return hasPro(await Purchases.restorePurchases());
}
