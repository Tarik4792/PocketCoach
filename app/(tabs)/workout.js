import { View, Text, ScrollView, StyleSheet, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { getAccessToken } from '../../lib/auth';
import { apiUrl } from '../../lib/api';
import { getProfile } from '../../lib/userProfile';
import { ExerciseClip } from '../../components/ExerciseClip';
import { paywallEnabled, isPro, FREE_WORKOUTS_PER_WEEK } from '../../lib/purchases';
import { calculateStreak } from '../../lib/streaks';
import {
  hasNotificationPermission,
  requestNotificationPermission,
  refreshStreakNudge,
} from '../../lib/notifications';

const SET_OPTIONS = ['Auto', '1', '2', '3', '4'];
const FOCUS_AREAS = ['Full Body', 'Lower Back', 'Upper Back', 'Core', 'Legs', 'Glutes', 'Shoulders', 'Chest', 'Arms'];

export default function WorkoutScreen() {
  const { minutes, fitnessLevel, equipment, goal } = useLocalSearchParams();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [workout, setWorkout] = useState(null);
  const [error, setError] = useState(null);
  const [expandedExercise, setExpandedExercise] = useState(null);
  const [exerciseDetails, setExerciseDetails] = useState({});
  const [loadingDetail, setLoadingDetail] = useState(null);
  const [saving, setSaving] = useState(false);
  const [focus, setFocus] = useState('Full Body');
  const [setsChoice, setSetsChoice] = useState('Auto');
  const [limitReached, setLimitReached] = useState(false);
  const [freeRemaining, setFreeRemaining] = useState(null);
  const [pro, setPro] = useState(false);
  const [slowNetwork, setSlowNetwork] = useState(false);

  // Refresh Pro status whenever the screen comes into view (e.g. back from the paywall)
  useFocusEffect(
    useCallback(() => {
      if (!paywallEnabled) return;
      let active = true;
      isPro().then((p) => {
        if (!active) return;
        setPro(p);
        if (p) setLimitReached(false);
      });
      return () => { active = false; };
    }, [])
  );

  // Timer state
  const [timerActive, setTimerActive] = useState(false);
  const [currentExIndex, setCurrentExIndex] = useState(0);
  const [currentSet, setCurrentSet] = useState(1);
  const [isResting, setIsResting] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [workoutComplete, setWorkoutComplete] = useState(false);
  const [repCount, setRepCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const intervalRef = useRef(null);
  const usedRef = useRef({});

  // If the saved profile changed since this workout was generated, discard it
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getProfile().then((saved) => {
        const u = usedRef.current;
        if (!active || !workout || timerActive || !u.equipment) return;
        if (saved.equipment !== u.equipment || saved.fitnessLevel !== u.fitnessLevel || saved.goal !== u.goal) {
          setWorkout(null);
          setExerciseDetails({});
          setExpandedExercise(null);
        }
      });
      return () => { active = false; };
    }, [workout, timerActive])
  );

  const parseDuration = (str) => {
    if (!str) return 30;
    const match = String(str).match(/(\d+)/);
    return match ? parseInt(match[1], 10) : 30;
  };

  // Sets for an exercise (older saved workouts have none, so default to 1)
  const setsOf = (ex) => Math.max(1, parseInt(ex?.sets, 10) || 1);
  const setsLabel = (ex) => (setsOf(ex) > 1 ? setsOf(ex) + ' × ' : '');
  const estimateMinutes = (w) => {
    const secs = w.exercises.reduce((sum, ex) => {
      const work = ex.duration ? parseDuration(ex.duration) : 45;
      return sum + setsOf(ex) * (work + parseDuration(ex.rest));
    }, 0);
    return Math.max(1, Math.round(secs / 60));
  };

  // A rep-based exercise has no duration: the user taps Done instead of a countdown.
  const isRepExercise = (ex) => !ex?.duration;
  const repPhase =
    timerActive && !isResting && !!workout && isRepExercise(workout.exercises[currentExIndex]);

  // Parse a rep target like "12 reps" or "8 reps each leg" (each side doubles it).
  const repTarget = (ex) => {
    const m = String(ex?.reps || '').match(/(\d+)/);
    const n = m ? parseInt(m[1], 10) : 10;
    return /each|per|side|leg|arm/i.test(String(ex?.reps || '')) ? n * 2 : n;
  };

  // Count-up clock while a rep exercise is on screen
  useEffect(() => {
    if (!repPhase) return;
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [repPhase, currentExIndex]);

  const tapRep = () => {
    const target = repTarget(workout.exercises[currentExIndex]);
    const next = repCount + 1;
    setRepCount(next);
    if (next >= target) handleTimerEnd();
  };

  useEffect(() => {
    if (!timerActive || repPhase) return;
    if (timeLeft > 0) {
      intervalRef.current = setInterval(() => {
        setTimeLeft((prev) => prev - 1);
      }, 1000);
    } else {
      handleTimerEnd();
    }
    return () => clearInterval(intervalRef.current);
  }, [timerActive, timeLeft, repPhase]);

  const startExercise = (index, set = 1) => {
    const ex = workout.exercises[index];
    setCurrentExIndex(index);
    setCurrentSet(set);
    setIsResting(false);
    setRepCount(0);
    setElapsed(0);
    setTimeLeft(isRepExercise(ex) ? 0 : parseDuration(ex.duration));
  };

  const finishWorkout = () => {
    setTimerActive(false);
    setWorkoutComplete(true);
    saveWorkout();
  };

  // After a set: rest. After the rest: next set, next exercise, or finish.
  const handleTimerEnd = () => {
    clearInterval(intervalRef.current);
    if (!workout) return;
    const ex = workout.exercises[currentExIndex];
    const lastExercise = currentExIndex + 1 >= workout.exercises.length;
    const lastSet = currentSet >= setsOf(ex);
    if (isResting) {
      if (!lastSet) startExercise(currentExIndex, currentSet + 1);
      else if (lastExercise) finishWorkout();
      else startExercise(currentExIndex + 1, 1);
    } else if (lastSet && lastExercise) {
      finishWorkout();
    } else {
      setIsResting(true);
      setTimeLeft(parseDuration(ex.rest));
    }
  };

  const saveWorkout = async () => {
    if (!workout) return;
    setSaving(true);
    try {
      await getAccessToken();
      const { error: insertError } = await supabase.from('workouts').insert({
        title: workout.title,
        theme: workout.theme || null,
        duration_minutes: workout ? estimateMinutes(workout) : (usedRef.current.minutes || parseInt(minutes, 10) || 10),
        exercises: workout.exercises,
        tip: workout.tip || null,
        fitness_level: usedRef.current.fitnessLevel || fitnessLevel || 'Intermediate',
        equipment: usedRef.current.equipment || equipment || 'None',
        goal: usedRef.current.goal || goal || 'Stay Active',
      });
      if (insertError) console.log('Failed to save workout:', insertError.message);
      else afterWorkoutSaved();
    } catch (e) {
      console.log('Failed to save workout:', e);
    } finally {
      setSaving(false);
    }
  };

  // After a saved workout: ask for notification permission after the first one,
  // then move the 7 PM streak nudge to tomorrow (they trained today).
  const afterWorkoutSaved = async () => {
    if (Platform.OS === 'web') return;
    try {
      const { data } = await supabase.from('workouts').select('created_at');
      const isFirstWorkout = data?.length === 1;
      let allowed = await hasNotificationPermission();
      if (!allowed && isFirstWorkout) allowed = await requestNotificationPermission();
      if (allowed && data) await refreshStreakNudge(true, calculateStreak(data));
    } catch (e) {
      console.log('Notification setup after workout failed:', e);
    }
  };

  const startTimer = () => {
    if (!workout) return;
    setWorkoutComplete(false);
    startExercise(0);
    setTimerActive(true);
  };

  const skipCurrent = () => {
    clearInterval(intervalRef.current);
    handleTimerEnd();
  };

  const stopTimer = () => {
    clearInterval(intervalRef.current);
    setTimerActive(false);
    setIsResting(false);
    setCurrentExIndex(0);
    setCurrentSet(1);
    setWorkoutComplete(false);
  };

  const generateWorkout = async () => {
    setLoading(true);
    setSlowNetwork(false);
    setError(null);
    setExerciseDetails({});
    setExpandedExercise(null);
    stopTimer();
    // Weak signal: show a hint after 10s, give up after 30s instead of hanging
    const controller = new AbortController();
    const slowTimer = setTimeout(() => setSlowNetwork(true), 10000);
    const abortTimer = setTimeout(() => controller.abort(), 30000);
    try {
      const previousWorkout = workout ? workout.exercises.map((e) => e.name).join(', ') : null;
      const token = await getAccessToken();
      // Use the settings passed from Home, or fall back to the saved profile
      const saved = await getProfile();
      const used = {
        minutes: parseInt(minutes, 10) || 10,
        fitnessLevel: saved.fitnessLevel || fitnessLevel || 'Intermediate',
        equipment: saved.equipment || equipment || 'None',
        goal: saved.goal || goal || 'Stay Active',
        sets: setsChoice,
        focus,
      };
      usedRef.current = used;
      const response = await fetch(apiUrl('/api/generate-workout'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
          'X-PocketCoach-Paywall': paywallEnabled ? '1' : '0',
        },
        body: JSON.stringify({ ...used, previousWorkout }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (response.status === 402 && data.code === 'limit_reached') {
        setWorkout(null);
        setLimitReached(true);
        setFreeRemaining(0);
        router.push('/paywall');
        return;
      }
      if (!response.ok || data.error) throw new Error(data.error || 'Request failed');
      const remaining = response.headers.get('X-Free-Remaining');
      if (remaining !== null) setFreeRemaining(remaining === 'unlimited' ? null : parseInt(remaining, 10));
      setLimitReached(false);
      setWorkout(data);
    } catch (err) {
      setWorkout(null);
      const connectionProblem =
        err?.name === 'AbortError' ||
        err instanceof TypeError ||
        /network/i.test(String(err?.message));
      setError(
        connectionProblem
          ? 'Weak or no signal 📶 PocketCoach needs a connection to build a new workout. Move somewhere with better signal and try again.'
          : 'Failed to generate workout. Please try again.'
      );
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(abortTimer);
      setSlowNetwork(false);
      setLoading(false);
    }
  };

  const toggleExercise = async (ex) => {
    if (expandedExercise === ex.name) { setExpandedExercise(null); return; }
    setExpandedExercise(ex.name);
    if (exerciseDetails[ex.name]) return;
    setLoadingDetail(ex.name);
    try {
      const token = await getAccessToken();
      const response = await fetch(apiUrl('/api/get-exercise'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ name: ex.name }),
      });
      const data = await response.json();
      setExerciseDetails((prev) => ({ ...prev, [ex.name]: data }));
    } catch (err) {
      setExerciseDetails((prev) => ({ ...prev, [ex.name]: { found: false } }));
    } finally {
      setLoadingDetail(null);
    }
  };

  const handleCompleteWorkout = async () => {
    await saveWorkout();
    router.push('/');
  };

  // Workout complete screen
  if (workoutComplete) {
    return (
      <View style={styles.timerScreen}>
        <Text style={styles.completeEmoji}>🎉</Text>
        <Text style={styles.completeTitle}>Workout Complete!</Text>
        <Text style={styles.completeSub}>You crushed it. Every minute counts.</Text>
        {saving && <ActivityIndicator size="small" color="#00C896" style={{ marginBottom: 16 }} />}
        <TouchableOpacity style={styles.timerBtn} onPress={() => router.push('/')}>
          <Text style={styles.timerBtnText}>Back to Home</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.timerBtnOutline}
          onPress={() => { setWorkoutComplete(false); generateWorkout(); }}
        >
          <Text style={styles.timerBtnOutlineText}>Generate Another</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Timer screen
  if (timerActive && workout) {
    const currentEx = workout.exercises[currentExIndex];
    const totalSets = workout.exercises.reduce((n, e) => n + setsOf(e), 0);
    const doneSets =
      workout.exercises.slice(0, currentExIndex).reduce((n, e) => n + setsOf(e), 0) +
      (currentSet - 1) + (isResting ? 1 : 0);
    const progress = (doneSets / totalSets) * 100;

    return (
      <View style={{ flex: 1, backgroundColor: '#0f0f0f' }}>
        <TouchableOpacity style={styles.stopBtn} onPress={stopTimer}>
          <Text style={styles.stopBtnText}>✕ Stop</Text>
        </TouchableOpacity>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.activeScreen}
          showsVerticalScrollIndicator={false}
        >
        <View style={styles.progressBarContainer}>
          <View style={[styles.progressBar, { width: `${progress}%` }]} />
        </View>
        <Text style={styles.progressText}>{currentExIndex + 1} / {workout.exercises.length}</Text>
        <Text style={styles.timerPhase}>{isResting ? '😮‍💨 Rest' : '💪 Exercise'}</Text>
        <Text style={styles.timerExName}>{isResting ? (currentSet < setsOf(currentEx) ? currentEx.name : (workout.exercises[currentExIndex + 1]?.name || 'Rest')) : currentEx.name}</Text>
        {!isResting && (
          <Text style={styles.timerExMeta}>
            {setsOf(currentEx) > 1 ? `Set ${currentSet} of ${setsOf(currentEx)} · ` : ''}{currentEx.duration || currentEx.reps}
          </Text>
        )}
        {!isResting && <ExerciseClip name={currentEx.name} style={styles.timerClip} />}

        {repPhase ? (
          <View style={{ alignItems: 'center' }}>
            <TouchableOpacity style={styles.doneBtn} onPress={tapRep} activeOpacity={0.7}>
              <Text style={styles.repCount}>{repCount}</Text>
              <Text style={styles.repOf}>of {repTarget(currentEx)} reps · tap each rep</Text>
            </TouchableOpacity>
            <Text style={styles.clock}>
              ⏱ {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
            </Text>
            <TouchableOpacity style={styles.skipBtn} onPress={skipCurrent}>
              <Text style={styles.skipBtnText}>Done early ✓</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.timerCircle}>
            <Text style={styles.timerNumber}>{timeLeft}</Text>
            <Text style={styles.timerSec}>sec</Text>
          </View>
        )}

        {isResting && (
          <Text style={styles.nextUp}>
            {currentSet < setsOf(currentEx)
              ? `Next: set ${currentSet + 1} of ${setsOf(currentEx)}`
              : currentExIndex + 1 < workout.exercises.length
                ? `Next: ${workout.exercises[currentExIndex + 1].name}`
                : ''}
          </Text>
        )}
        {!isResting && currentExIndex + 1 < workout.exercises.length && (
          <Text style={styles.nextUp}>Next: {currentSet < setsOf(currentEx) ? `set ${currentSet + 1} of ${setsOf(currentEx)}` : workout.exercises[currentExIndex + 1].name}</Text>
        )}
        {!repPhase && (
          <TouchableOpacity style={styles.skipBtn} onPress={skipCurrent}>
            <Text style={styles.skipBtnText}>Skip →</Text>
          </TouchableOpacity>
        )}
        </ScrollView>
      </View>
    );
  }

  // Main workout screen
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Your {minutes || 10}-Min Workout</Text>
      {workout?.theme && <Text style={styles.theme}>🎯 {workout.theme}</Text>}
      <Text style={styles.sub}>Tap any exercise to see how it is done</Text>

      <Text style={styles.focusLabel}>Focus area</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.focusRow}>
        {FOCUS_AREAS.map((a) => (
          <TouchableOpacity
            key={a}
            style={[styles.chip, focus === a && styles.chipActive]}
            onPress={() => setFocus(a)}
          >
            <Text style={[styles.chipText, focus === a && styles.chipTextActive]}>{a}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <Text style={styles.painNote}>
        {focus === 'Lower Back'
          ? 'Go gently. Stop right away if you feel pain, and check with your doctor first if your back is sore or injured.'
          : 'Stop if you feel pain.'}
      </Text>

      <Text style={styles.focusLabel}>Sets per exercise</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.focusRow}>
        {SET_OPTIONS.map((o) => (
          <TouchableOpacity
            key={o}
            style={[styles.chip, setsChoice === o && styles.chipActive]}
            onPress={() => setSetsChoice(o)}
          >
            <Text style={[styles.chipText, setsChoice === o && styles.chipTextActive]}>{o}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <Text style={styles.painNote}>Auto picks sets to fit your time. Your choice applies the next time you generate.</Text>

      {limitReached && !pro && !loading && (
        <View style={styles.limitBox}>
          <Text style={styles.limitTitle}>You've used your {FREE_WORKOUTS_PER_WEEK} free workouts this week</Text>
          <Text style={styles.limitText}>Go Pro for unlimited AI workouts, or come back when your free workouts refresh.</Text>
          <TouchableOpacity style={styles.generateBtn} onPress={() => router.push('/paywall')}>
            <Text style={styles.generateText}>⭐ Go Pro</Text>
          </TouchableOpacity>
        </View>
      )}

      {paywallEnabled && !pro && !limitReached && freeRemaining !== null && !loading && (
        <TouchableOpacity onPress={() => router.push('/paywall')}>
          <Text style={styles.freeNote}>
            {freeRemaining} free workout{freeRemaining === 1 ? '' : 's'} left this week · <Text style={styles.freeNoteLink}>Go Pro</Text>
          </Text>
        </TouchableOpacity>
      )}

      {!workout && !loading && !(limitReached && !pro) && (
        <TouchableOpacity style={styles.generateBtn} onPress={generateWorkout}>
          <Text style={styles.generateText}>⚡ Generate My Workout</Text>
        </TouchableOpacity>
      )}

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={generateWorkout}>
            <Text style={styles.retryText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#00C896" />
          <Text style={styles.loadingText}>Building your workout...</Text>
          {slowNetwork && (
            <Text style={styles.slowText}>Taking longer than usual. Your signal may be weak.</Text>
          )}
        </View>
      )}

      {workout && !loading && (
        <View>
          <Text style={styles.workoutTitle}>{workout.title}</Text>
          <Text style={styles.estimate}>⏱ About {estimateMinutes(workout)} min · {workout.exercises.length} exercises</Text>
          <TouchableOpacity style={styles.startTimerBtn} onPress={startTimer}>
            <Text style={styles.startTimerText}>▶ Start Workout Timer</Text>
          </TouchableOpacity>

          {workout.exercises.map((ex, i) => (
            <View key={i}>
              <TouchableOpacity
                style={[styles.exerciseCard, expandedExercise === ex.name && styles.exerciseCardActive]}
                onPress={() => toggleExercise(ex)}
              >
                <Text style={styles.exNum}>{i + 1}</Text>
                <View style={styles.exInfo}>
                  <Text style={styles.exName}>{ex.name}</Text>
                  <Text style={styles.exMeta}>{setsLabel(ex)}{ex.duration || ex.reps} · Rest {ex.rest}</Text>
                </View>
                <Text style={styles.arrow}>{expandedExercise === ex.name ? '▲' : '▼'}</Text>
              </TouchableOpacity>

              {expandedExercise === ex.name && (
                <View style={styles.detailBox}>
                  <ExerciseClip name={ex.name} style={styles.detailClip} />
                  {loadingDetail === ex.name ? (
                    <View style={styles.loadingBox}><ActivityIndicator size="small" color="#00C896" /></View>
                  ) : (
                    <View>
                      {exerciseDetails[ex.name]?.targetMuscle && (
                        <View style={styles.muscleRow}>
                          <View style={styles.muscleTag}><Text style={styles.muscleTagText}>🎯 {exerciseDetails[ex.name].targetMuscle}</Text></View>
                          {exerciseDetails[ex.name]?.bodyPart && <View style={styles.muscleTag}><Text style={styles.muscleTagText}>💪 {exerciseDetails[ex.name].bodyPart}</Text></View>}
                          {exerciseDetails[ex.name]?.difficulty && <View style={styles.muscleTag}><Text style={styles.muscleTagText}>⚡ {exerciseDetails[ex.name].difficulty}</Text></View>}
                        </View>
                      )}
                      {exerciseDetails[ex.name]?.secondaryMuscles?.length > 0 && (
                        <Text style={styles.secondary}>Also works: {exerciseDetails[ex.name].secondaryMuscles.join(', ')}</Text>
                      )}
                      {exerciseDetails[ex.name]?.instructions?.length > 0 ? (
                        <View>
                          <Text style={styles.instructionsTitle}>How to do it:</Text>
                          {exerciseDetails[ex.name].instructions.map((step, j) => (
                            <Text key={j} style={styles.instructionStep}>{j + 1}. {step}</Text>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.noData}>No details found — search "{ex.name}" on YouTube for a demo.</Text>
                      )}
                    </View>
                  )}
                </View>
              )}
            </View>
          ))}

          {workout.tip && (
            <View style={styles.tipBox}>
              <Text style={styles.tipText}>💡 {workout.tip}</Text>
            </View>
          )}
          <Text style={styles.disclaimer}>
            PocketCoach gives general fitness suggestions, not medical advice. Check with your doctor before starting a new exercise program, and stop if you feel pain or dizziness.
          </Text>
          <TouchableOpacity style={styles.completeBtn} onPress={handleCompleteWorkout}>
            <Text style={styles.completeBtnText}>{saving ? 'Saving...' : '✅ Complete Workout'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.regenerateBtn} onPress={generateWorkout}>
            <Text style={styles.regenerateText}>⚡ Generate Another</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f0f' },
  focusLabel: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 10 },
  focusRow: { flexGrow: 0, marginBottom: 10 },
  chip: { backgroundColor: '#1a1a1a', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 9, borderWidth: 1, borderColor: '#333', marginRight: 8 },
  chipActive: { backgroundColor: '#00C896', borderColor: '#00C896' },
  chipText: { color: '#aaa', fontSize: 14, fontWeight: '600' },
  chipTextActive: { color: '#000' },
  painNote: { color: '#888', fontSize: 12, lineHeight: 18, marginBottom: 24 },
  limitBox: { backgroundColor: '#1a1a1a', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#00C896', marginBottom: 16, gap: 10 },
  limitTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  limitText: { color: '#aaa', fontSize: 14, lineHeight: 20, marginBottom: 6 },
  freeNote: { color: '#888', fontSize: 13, textAlign: 'center', marginBottom: 16 },
  freeNoteLink: { color: '#00C896', fontWeight: '600' },
  content: { padding: 24, paddingTop: 40 },
  heading: { fontSize: 26, fontWeight: '700', color: '#fff', marginBottom: 4 },
  theme: { fontSize: 13, color: '#00C896', marginBottom: 4, textTransform: 'capitalize' },
  sub: { fontSize: 13, color: '#666', marginBottom: 32 },
  generateBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center' },
  generateText: { color: '#000', fontWeight: '700', fontSize: 16 },
  loadingBox: { alignItems: 'center', marginTop: 20, gap: 8 },
  loadingText: { color: '#aaa', fontSize: 15 },
  slowText: { color: '#888', fontSize: 13, textAlign: 'center' },
  errorBox: { alignItems: 'center', marginTop: 40, gap: 16 },
  errorText: { color: '#ff6b6b', fontSize: 15, textAlign: 'center' },
  retryBtn: { backgroundColor: '#1a1a1a', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#333' },
  retryText: { color: '#aaa', fontWeight: '600' },
  estimate: { color: '#888', fontSize: 13, marginTop: -8, marginBottom: 16 },
  workoutTitle: { fontSize: 20, fontWeight: '700', color: '#fff', marginBottom: 16 },
  startTimerBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center', marginBottom: 24 },
  startTimerText: { color: '#000', fontWeight: '700', fontSize: 16 },
  exerciseCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1a1a1a', borderRadius: 14, padding: 16, marginBottom: 2, borderWidth: 1, borderColor: '#333', gap: 16 },
  exerciseCardActive: { borderColor: '#00C896', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  exNum: { fontSize: 20, fontWeight: '700', color: '#00C896', width: 28 },
  exInfo: { flex: 1 },
  exName: { fontSize: 16, fontWeight: '600', color: '#fff', marginBottom: 4 },
  exMeta: { fontSize: 13, color: '#666' },
  arrow: { color: '#00C896', fontSize: 12 },
  detailBox: { backgroundColor: '#111', borderWidth: 1, borderTopWidth: 0, borderColor: '#00C896', borderBottomLeftRadius: 14, borderBottomRightRadius: 14, padding: 16, marginBottom: 12 },
  muscleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  muscleTag: { backgroundColor: '#1a2e1a', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: '#00C896' },
  muscleTagText: { color: '#00C896', fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  secondary: { color: '#666', fontSize: 12, marginBottom: 12, textTransform: 'capitalize' },
  instructionsTitle: { fontSize: 15, fontWeight: '600', color: '#fff', marginBottom: 10 },
  instructionStep: { fontSize: 13, color: '#aaa', marginBottom: 8, lineHeight: 20 },
  noData: { color: '#555', fontSize: 13, fontStyle: 'italic' },
  detailClip: { marginBottom: 14 },
  timerClip: { width: '70%', marginBottom: 20 },
  tipBox: { backgroundColor: '#1a2e1a', borderRadius: 14, padding: 16, marginBottom: 16, marginTop: 8, borderWidth: 1, borderColor: '#00C896' },
  tipText: { color: '#00C896', fontSize: 14, lineHeight: 20 },
  disclaimer: { color: '#666', fontSize: 12, lineHeight: 18, textAlign: 'center', marginBottom: 16 },
  completeBtn: { backgroundColor: '#1a1a1a', borderRadius: 16, padding: 18, alignItems: 'center', marginBottom: 12, borderWidth: 1, borderColor: '#00C896' },
  completeBtnText: { color: '#00C896', fontWeight: '700', fontSize: 16 },
  regenerateBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center' },
  regenerateText: { color: '#000', fontWeight: '700', fontSize: 16 },
  timerScreen: { flex: 1, backgroundColor: '#0f0f0f', alignItems: 'center', justifyContent: 'center', padding: 24, paddingTop: 110 },
  activeScreen: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 16, paddingBottom: 60 },
  stopBtn: { alignSelf: 'flex-start', paddingHorizontal: 24, paddingTop: 12, paddingBottom: 4 },
  stopBtnText: { color: '#666', fontSize: 16 },
  progressBarContainer: { width: '100%', height: 4, backgroundColor: '#222', borderRadius: 2, marginBottom: 8 },
  progressBar: { height: 4, backgroundColor: '#00C896', borderRadius: 2 },
  progressText: { color: '#666', fontSize: 13, marginBottom: 20 },
  timerPhase: { fontSize: 18, color: '#00C896', fontWeight: '600', marginBottom: 8 },
  timerExName: { fontSize: 28, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 8 },
  timerExMeta: { fontSize: 15, color: '#aaa', marginBottom: 20 },
  timerCircle: { width: 150, height: 150, borderRadius: 75, borderWidth: 4, borderColor: '#00C896', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  timerNumber: { fontSize: 64, fontWeight: '700', color: '#fff' },
  timerSec: { fontSize: 16, color: '#666' },
  doneBtn: { backgroundColor: '#00C896', borderRadius: 75, width: 150, height: 150, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  repCount: { color: '#000', fontWeight: '800', fontSize: 60 },
  repOf: { color: '#00352a', fontWeight: '600', fontSize: 11, marginTop: 2 },
  clock: { color: '#aaa', fontSize: 22, fontWeight: '600', marginBottom: 12, fontVariant: ['tabular-nums'] },
  doneBtnText: { color: '#000', fontWeight: '700', fontSize: 24 },
  nextUp: { fontSize: 14, color: '#666', marginBottom: 16 },
  skipBtn: { backgroundColor: '#1a1a1a', borderRadius: 12, paddingHorizontal: 32, paddingVertical: 14, borderWidth: 1, borderColor: '#333' },
  skipBtnText: { color: '#aaa', fontWeight: '600', fontSize: 15 },
  completeEmoji: { fontSize: 64, marginBottom: 16 },
  completeTitle: { fontSize: 32, fontWeight: '700', color: '#fff', marginBottom: 8 },
  completeSub: { fontSize: 16, color: '#aaa', marginBottom: 48, textAlign: 'center' },
  timerBtn: { backgroundColor: '#00C896', borderRadius: 16, padding: 18, alignItems: 'center',width: '100%', marginBottom: 12 },
  timerBtnText: { color: '#000', fontWeight: '700', fontSize: 16 },
  timerBtnOutline: { backgroundColor: '#1a1a1a', borderRadius: 16, padding: 18, alignItems: 'center', width: '100%', borderWidth: 1, borderColor: '#00C896' },
  timerBtnOutlineText: { color: '#00C896', fontWeight: '700', fontSize: 16 },
});