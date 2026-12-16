import { View, Text, ScrollView, StyleSheet, TouchableOpacity, Alert, Platform, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useState, useEffect, useCallback } from 'react';
import { useRouter, useFocusEffect } from 'expo-router';
import { paywallEnabled, isPro, restorePurchases } from '../../lib/purchases';
import { getProfile, updateProfile } from '../../lib/userProfile';
import { deleteMyData } from '../../lib/auth';
import {
  requestNotificationPermission,
  scheduleWorkoutReminder,
  cancelWorkoutReminder,
  cancelStreakNudge,
} from '../../lib/notifications';

const REMINDER_KEY = 'workoutReminder';
const REMINDER_OPTIONS = [
  { label: 'Off', value: null },
  { label: '7 AM', value: { hour: 7, minute: 0 } },
  { label: '12 PM', value: { hour: 12, minute: 0 } },
  { label: '6 PM', value: { hour: 18, minute: 0 } },
  { label: '8 PM', value: { hour: 20, minute: 0 } },
];

export default function ProfileScreen() {
  const router = useRouter();
  const [fitnessLevel, setFitnessLevel] = useState('Intermediate');
  const [equipment, setEquipment] = useState('None');
  const [goal, setGoal] = useState('Stay Active');
  const [name, setName] = useState('');
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pro, setPro] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reminder, setReminder] = useState('Off');

  useFocusEffect(
    useCallback(() => {
      if (!paywallEnabled) return;
      let active = true;
      isPro().then((p) => { if (active) setPro(p); });
      return () => { active = false; };
    }, [])
  );

  const handleRestore = async () => {
    setRestoring(true);
    try {
      const ok = await restorePurchases();
      setPro(ok);
      Alert.alert(ok ? 'Restored' : 'Nothing to restore', ok ? 'Your Pro subscription is active.' : 'No active Pro subscription was found for this Apple ID.');
    } catch (e) {
      Alert.alert('Restore failed', e?.message || 'Please try again.');
    } finally {
      setRestoring(false);
    }
  };

  useEffect(() => {
    getProfile().then((profile) => {
      setFitnessLevel(profile.fitnessLevel);
      setEquipment(profile.equipment);
      setGoal(profile.goal);
      setName(profile.name);
    });
    AsyncStorage.getItem(REMINDER_KEY)
      .then((v) => { if (v) setReminder(v); })
      .catch(() => {});
  }, []);

  // Turn the daily workout reminder on, change its time, or turn it off
  const chooseReminder = async (option) => {
    try {
      if (!option.value) {
        await cancelWorkoutReminder();
        await AsyncStorage.setItem(REMINDER_KEY, 'Off');
        setReminder('Off');
        return;
      }
      const allowed = await requestNotificationPermission();
      if (!allowed) {
        Alert.alert(
          'Notifications are off',
          'To get workout reminders, allow notifications for PocketCoach in Settings.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ]
        );
        return;
      }
      await scheduleWorkoutReminder(option.value.hour, option.value.minute);
      await AsyncStorage.setItem(REMINDER_KEY, option.label);
      setReminder(option.label);
    } catch (e) {
      console.log('Reminder update failed:', e);
      Alert.alert('Could not set reminder', 'Please try again.');
    }
  };

  const handleSave = async () => {
    await updateProfile({ fitnessLevel, equipment, goal });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await deleteMyData();
      if (Platform.OS !== 'web') {
        await cancelWorkoutReminder().catch(() => {});
        await cancelStreakNudge().catch(() => {});
      }
      await AsyncStorage.clear();
      router.replace('/onboarding');
    } catch (e) {
      console.log('Delete failed:', e);
      const msg = 'Something went wrong. Please try again.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Could not delete', msg);
    } finally {
      setDeleting(false);
    }
  };

  const confirmDelete = () => {
    const title = 'Delete all my data?';
    const msg = "This permanently removes your workout history and profile from this device and our servers. This can't be undone.";
    if (Platform.OS === 'web') {
      if (window.confirm(title + '\n\n' + msg)) doDelete();
      return;
    }
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: doDelete },
    ]);
  };

  const Option = ({ label, selected, onPress }) => (
    <TouchableOpacity
      style={[styles.optionBtn, selected && styles.optionActive]}
      onPress={onPress}
    >
      <Text style={[styles.optionText, selected && styles.optionTextActive]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Profile</Text>
      <View style={styles.avatarRow}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{name ? name[0].toUpperCase() : '?'}</Text>
        </View>
        <View>
          <Text style={styles.name}>{name || 'Your Name'}</Text>
          <Text style={styles.sub}>Busy Professional 💼</Text>
        </View>
      </View>

      {paywallEnabled && (
        <View style={styles.proCard}>
          <Text style={styles.proTitle}>{pro ? '⭐ PocketCoach Pro · Active' : 'PocketCoach Free'}</Text>
          <Text style={styles.proSub}>{pro ? 'Unlimited AI workouts.' : '3 AI workouts a week. Go Pro for unlimited.'}</Text>
          {pro ? (
            <TouchableOpacity onPress={() => Linking.openURL('https://apps.apple.com/account/subscriptions')}>
              <Text style={styles.proLink}>Manage subscription</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity style={styles.saveBtn} onPress={() => router.push('/paywall')}>
                <Text style={styles.saveBtnText}>⭐ Go Pro</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleRestore} disabled={restoring}>
                <Text style={styles.proLink}>{restoring ? 'Restoring...' : 'Restore Purchases'}</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      <Text style={styles.sectionLabel}>Fitness Level</Text>
      <View style={styles.optionRow}>
        {['Beginner', 'Intermediate', 'Advanced'].map((level) => (
          <Option key={level} label={level} selected={fitnessLevel === level} onPress={() => setFitnessLevel(level)} />
        ))}
      </View>

      <Text style={styles.sectionLabel}>Equipment</Text>
      <View style={styles.optionRow}>
        {['None', 'Dumbbells', 'Resistance Bands', 'Full Gym'].map((eq) => (
          <Option key={eq} label={eq} selected={equipment === eq} onPress={() => setEquipment(eq)} />
        ))}
      </View>

      <Text style={styles.sectionLabel}>Goal</Text>
      <View style={styles.optionRow}>
        {['Lose Weight', 'Build Strength', 'Stay Active'].map((g) => (
          <Option key={g} label={g} selected={goal === g} onPress={() => setGoal(g)} />
        ))}
      </View>

      <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
        <Text style={styles.saveBtnText}>{saved ? '✅ Saved!' : 'Save Preferences'}</Text>
      </TouchableOpacity>

      {Platform.OS !== 'web' && (
        <>
          <Text style={[styles.sectionLabel, { marginTop: 32 }]}>Daily Workout Reminder</Text>
          <View style={styles.optionRow}>
            {REMINDER_OPTIONS.map((o) => (
              <Option key={o.label} label={o.label} selected={reminder === o.label} onPress={() => chooseReminder(o)} />
            ))}
          </View>
        </>
      )}

      <TouchableOpacity style={styles.deleteBtn} onPress={confirmDelete} disabled={deleting}>
        <Text style={styles.deleteBtnText}>{deleting ? 'Deleting...' : 'Delete my data'}</Text>
      </TouchableOpacity>

      <Text style={styles.disclaimer}>
        PocketCoach gives general fitness suggestions, not medical advice. Check with your doctor before starting a new exercise program, and stop if you feel pain or dizziness.
      </Text>

      <View style={styles.linksRow}>
        <TouchableOpacity onPress={() => router.push('/support')}>
          <Text style={styles.linkText}>Support</Text>
        </TouchableOpacity>
        <Text style={styles.linkDot}>·</Text>
        <TouchableOpacity onPress={() => router.push('/privacy')}>
          <Text style={styles.linkText}>Privacy Policy</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f0f' },
  content: { padding: 24, paddingTop: 40 },
  heading: { fontSize: 26, fontWeight: '700', color: '#fff', marginBottom: 24 },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 32 },
  avatar: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#00C896', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 24, fontWeight: '700', color: '#000' },
  name: { fontSize: 20, fontWeight: '700', color: '#fff' },
  sub: { fontSize: 14, color: '#aaa' },
  proCard: { backgroundColor: '#1a1a1a', borderRadius: 16, padding: 18, borderWidth: 1, borderColor: '#00C896', marginBottom: 28, gap: 6 },
  proTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  proSub: { color: '#aaa', fontSize: 14, marginBottom: 4 },
  proLink: { color: '#00C896', fontSize: 14, fontWeight: '600', textAlign: 'center', paddingTop: 12 },
  sectionLabel: { fontSize: 13, color: '#666', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 12, marginTop: 8 },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 24 },
  optionBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderWidth: 1, borderColor: '#333', backgroundColor: '#1a1a1a' },
  optionActive: { backgroundColor: '#00C896', borderColor: '#00C896' },
  optionText: { color: '#aaa', fontSize: 14 },
  optionTextActive: { color: '#000', fontWeight: '600' },
  saveBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center', marginTop: 8 },
  saveBtnText: { color: '#000', fontWeight: '700', fontSize: 16 },
  deleteBtn: { borderRadius: 16, padding: 16, alignItems: 'center', marginTop: 16, borderWidth: 1, borderColor: '#ff6b6b' },
  deleteBtnText: { color: '#ff6b6b', fontWeight: '600', fontSize: 15 },
  disclaimer: { color: '#666', fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 20 },
  linksRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 24, marginBottom: 8 },
  linkText: { color: '#666', fontSize: 14 },
  linkDot: { color: '#666', fontSize: 14 },
});