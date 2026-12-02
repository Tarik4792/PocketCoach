import { View, Text, ScrollView, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getPackages, buyPackage, restorePurchases, FREE_WORKOUTS_PER_WEEK } from '../lib/purchases';

const TERMS_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

const PERIOD_LABEL = { ANNUAL: 'year', MONTHLY: 'month', WEEKLY: 'week', SIX_MONTH: '6 months', THREE_MONTH: '3 months', TWO_MONTH: '2 months' };
const NAME_LABEL = { ANNUAL: 'Yearly', MONTHLY: 'Monthly', WEEKLY: 'Weekly', SIX_MONTH: '6 Months', THREE_MONTH: '3 Months', TWO_MONTH: '2 Months', LIFETIME: 'Lifetime' };

const BENEFITS = [
  'Unlimited AI-generated workouts',
  'Regenerate as often as you like',
  'Built around your level, equipment and goal',
  'Supports an independent developer 🙏',
];

export default function PaywallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [packages, setPackages] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    getPackages()
      .then((list) => {
        // Show yearly first, then monthly, then anything else
        const order = ['ANNUAL', 'MONTHLY'];
        const sorted = [...list].sort((a, b) => {
          const ia = order.indexOf(a.packageType); const ib = order.indexOf(b.packageType);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        setPackages(sorted);
        setSelected(sorted[0] || null);
        setLoadError(sorted.length === 0);
      })
      .catch((e) => {
        console.log('Offerings failed:', e);
        setLoadError(true);
      })
      .finally(() => setLoading(false));
  }, []);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const purchase = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const ok = await buyPackage(selected);
      if (ok) {
        Alert.alert("You're Pro! 🎉", 'Unlimited workouts are unlocked.', [{ text: "Let's go", onPress: close }]);
      }
    } catch (e) {
      Alert.alert('Purchase failed', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      const ok = await restorePurchases();
      if (ok) Alert.alert('Restored', 'Your Pro subscription is active.', [{ text: 'OK', onPress: close }]);
      else Alert.alert('Nothing to restore', 'No active Pro subscription was found for this Apple ID.');
    } catch (e) {
      Alert.alert('Restore failed', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const monthly = packages.find((p) => p.packageType === 'MONTHLY');
  const savingsFor = (pkg) => {
    if (pkg.packageType !== 'ANNUAL' || !monthly) return null;
    const pct = Math.round((1 - pkg.product.price / (monthly.product.price * 12)) * 100);
    return pct > 0 ? `Save ${pct}%` : null;
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }]}>
      <TouchableOpacity onPress={close} style={styles.closeBtn} disabled={busy}>
        <Text style={styles.closeText}>✕</Text>
      </TouchableOpacity>

      <Text style={styles.emoji}>⭐</Text>
      <Text style={styles.heading}>PocketCoach Pro</Text>
      <Text style={styles.subtitle}>Free includes {FREE_WORKOUTS_PER_WEEK} AI workouts a week. Pro removes the limit.</Text>

      <View style={styles.benefits}>
        {BENEFITS.map((b) => (
          <Text key={b} style={styles.benefit}>✓  {b}</Text>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator size="large" color="#00C896" style={{ marginVertical: 32 }} />
      ) : loadError ? (
        <Text style={styles.errorText}>Plans couldn't load right now. Check your connection and try again.</Text>
      ) : (
        packages.map((pkg) => {
          const active = selected?.identifier === pkg.identifier;
          const period = PERIOD_LABEL[pkg.packageType];
          const savings = savingsFor(pkg);
          return (
            <TouchableOpacity
              key={pkg.identifier}
              style={[styles.plan, active && styles.planActive]}
              onPress={() => setSelected(pkg)}
              disabled={busy}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.planName}>{NAME_LABEL[pkg.packageType] || pkg.product.title}</Text>
                <Text style={styles.planPrice}>{pkg.product.priceString}{period ? ` / ${period}` : ''}</Text>
              </View>
              {savings && (
                <View style={styles.badge}><Text style={styles.badgeText}>{savings}</Text></View>
              )}
            </TouchableOpacity>
          );
        })
      )}

      <TouchableOpacity
        style={[styles.buyBtn, (!selected || busy) && { opacity: 0.5 }]}
        onPress={purchase}
        disabled={!selected || busy}
      >
        {busy ? <ActivityIndicator color="#000" /> : <Text style={styles.buyText}>Continue</Text>}
      </TouchableOpacity>

      <TouchableOpacity onPress={restore} disabled={busy} style={styles.restoreBtn}>
        <Text style={styles.restoreText}>Restore Purchases</Text>
      </TouchableOpacity>

      <Text style={styles.legal}>
        Payment is charged to your Apple ID when you confirm. Your subscription renews automatically at the same price unless you cancel at least 24 hours before the end of the current period. Manage or cancel any time in your App Store account settings.
      </Text>

      <View style={styles.linksRow}>
        <TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)}>
          <Text style={styles.linkText}>Terms of Use</Text>
        </TouchableOpacity>
        <Text style={styles.linkText}>·</Text>
        <TouchableOpacity onPress={() => router.push('/privacy')}>
          <Text style={styles.linkText}>Privacy Policy</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f0f' },
  content: { padding: 24 },
  closeBtn: { alignSelf: 'flex-end', padding: 8 },
  closeText: { color: '#888', fontSize: 22 },
  emoji: { fontSize: 44, textAlign: 'center', marginTop: 4 },
  heading: { fontSize: 28, fontWeight: '800', color: '#fff', textAlign: 'center', marginTop: 8 },
  subtitle: { fontSize: 15, color: '#aaa', textAlign: 'center', marginTop: 8, marginBottom: 24, lineHeight: 21 },
  benefits: { backgroundColor: '#1a1a1a', borderRadius: 16, padding: 18, gap: 10, marginBottom: 24, borderWidth: 1, borderColor: '#333' },
  benefit: { color: '#fff', fontSize: 15 },
  plan: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1a1a1a', borderRadius: 16, padding: 18, marginBottom: 12, borderWidth: 2, borderColor: '#333' },
  planActive: { borderColor: '#00C896' },
  planName: { color: '#fff', fontSize: 17, fontWeight: '700' },
  planPrice: { color: '#aaa', fontSize: 14, marginTop: 4 },
  badge: { backgroundColor: '#00C896', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  badgeText: { color: '#000', fontSize: 12, fontWeight: '700' },
  errorText: { color: '#ff6b6b', fontSize: 14, textAlign: 'center', marginVertical: 24 },
  buyBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center', marginTop: 8 },
  buyText: { color: '#000', fontWeight: '800', fontSize: 17 },
  restoreBtn: { alignItems: 'center', padding: 14 },
  restoreText: { color: '#00C896', fontSize: 15, fontWeight: '600' },
  legal: { color: '#666', fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 4 },
  linksRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 14 },
  linkText: { color: '#888', fontSize: 13 },
});
