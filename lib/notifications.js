import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const WORKOUT_REMINDER_ID = 'workout-reminder';
const STREAK_NUDGE_ID = 'streak-nudge';
const STREAK_NUDGE_HOUR = 19; // 7 PM

// Show notifications even when the app is open
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Ask for permission. Returns true if allowed.
export async function requestNotificationPermission() {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;

  const result = await Notifications.requestPermissionsAsync();
  if (Platform.OS === 'android' && result.granted) {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  return result.granted;
}

export async function hasNotificationPermission() {
  const { granted } = await Notifications.getPermissionsAsync();
  return granted;
}

// Daily workout reminder at the time the user picks
export async function scheduleWorkoutReminder(hour, minute) {
  await cancelWorkoutReminder();
  await Notifications.scheduleNotificationAsync({
    identifier: WORKOUT_REMINDER_ID,
    content: {
      title: 'Time to train 💪',
      body: 'Your PocketCoach workout is ready when you are.',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute,
    },
  });
}

export async function cancelWorkoutReminder() {
  await Notifications.cancelScheduledNotificationAsync(WORKOUT_REMINDER_ID);
}

// Streak nudge at 7 PM if the user hasn't trained today.
// Call this when the app opens and after every finished workout.
export async function refreshStreakNudge(trainedToday, streakCount = 0) {
  await Notifications.cancelScheduledNotificationAsync(STREAK_NUDGE_ID);

  const now = new Date();
  const next = new Date();
  next.setHours(STREAK_NUDGE_HOUR, 0, 0, 0);

  // Already trained today, or it's past 7 PM: nudge tomorrow instead
  if (trainedToday || now >= next) {
    next.setDate(next.getDate() + 1);
  }

  const body =
    streakCount > 0
      ? `Don't break your ${streakCount}-day streak 🔥 A quick workout keeps it alive.`
      : 'A quick workout today starts a new streak 🔥';

  await Notifications.scheduleNotificationAsync({
    identifier: STREAK_NUDGE_ID,
    content: { title: 'Keep it going', body },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: next,
    },
  });
}

export async function cancelStreakNudge() {
  await Notifications.cancelScheduledNotificationAsync(STREAK_NUDGE_ID);
}