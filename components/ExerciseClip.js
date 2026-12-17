import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useVideoPlayer, VideoView } from 'expo-video';

// Public Supabase Storage bucket that holds the rendered 3D clips.
const CLIP_BASE =
  'https://dyrmiodwoobwicynsoih.supabase.co/storage/v1/object/public/exercise-videos/';

// The clip list lives in this bucket too, so new clips go live without an app update.
const CLIP_LIST_URL = CLIP_BASE + 'clips.json';
const CACHE_KEY = 'pocketcoach.clipList.v1';

// Built-in list: used until clips.json loads, and if it can't load (offline, bad file).
// Each clip lists the words an exercise name must contain, plus extra words that
// are still OK. Any other word (e.g. "knee", "jump", "goblet") means it's a
// different variation, so we show no clip rather than the wrong form.
const BUILT_IN_CLIPS = [
  { file: 'pushup_l2.mp4', need: [['push', 'up'], ['pushup']], ok: ['standard', 'regular', 'full', 'bodyweight', 'classic', 'basic'] },
  { file: 'squat_l1.mp4', need: [['squat']], ok: ['bodyweight', 'air', 'basic', 'regular', 'standard'] },
  { file: 'curl_l1.mp4', need: [['curl']], ok: ['dumbbell', 'bicep', 'standing', 'alternate'] },
  { file: 'jumpingjack_l1.mp4', need: [['jumping', 'jack'], ['jumpingjack']], ok: [] },
  { file: 'plank_l1.mp4', need: [['plank']], ok: ['high', 'hold', 'standard', 'front', 'straight', 'arm'] },
  { file: 'situp_l1.mp4', need: [['sit', 'up'], ['situp']], ok: ['basic', 'standard', 'full'] },
  { file: 'crunch_l1.mp4', need: [['bicycle', 'crunch'], ['bicycle']], ok: ['crunche', 'crunch'] },
  { file: 'burpee_l1.mp4', need: [['burpee']], ok: ['standard', 'full', 'classic'] },
  { file: 'kettlebell_l1.mp4', need: [['kettlebell', 'swing']], ok: ['russian', 'two', 'hand', 'handed'] },
];

// ---------- Remote clip list ----------

let clips = BUILT_IN_CLIPS;
let loadStarted = false;
const listeners = new Set();

const isWordList = (a) => Array.isArray(a) && a.every((w) => typeof w === 'string' && w.length > 0);

// Keep only well-formed entries, so one typo in clips.json can't break the app.
function cleanList(data) {
  const list = Array.isArray(data) ? data : data && data.clips;
  if (!Array.isArray(list)) return null;
  const good = list
    .filter(
      (c) =>
        c &&
        typeof c.file === 'string' &&
        /^[a-z0-9_\-]+\.mp4$/i.test(c.file) &&
        Array.isArray(c.need) &&
        c.need.length > 0 &&
        c.need.every(isWordList) &&
        (c.ok === undefined || isWordList(c.ok) || (Array.isArray(c.ok) && c.ok.length === 0))
    )
    .map((c) => ({
      file: c.file,
      need: c.need.map((n) => n.map((w) => w.toLowerCase())),
      ok: (c.ok || []).map((w) => w.toLowerCase()),
    }));
  return good.length ? good : null;
}

function setClips(next) {
  clips = next;
  listeners.forEach((fn) => fn(next));
}

// Loads once per app launch: last saved list first (instant), then the fresh one.
function loadClipList() {
  if (loadStarted) return;
  loadStarted = true;

  AsyncStorage.getItem(CACHE_KEY)
    .then((saved) => {
      const list = saved ? cleanList(JSON.parse(saved)) : null;
      if (list) setClips(list);
    })
    .catch(() => {});

  // New URL every 5 minutes so a freshly uploaded clips.json isn't hidden by the CDN cache.
  const bust = Math.floor(Date.now() / 300000);
  fetch(`${CLIP_LIST_URL}?v=${bust}`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const list = cleanList(data);
      if (!list) return;
      setClips(list);
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(list)).catch(() => {});
    })
    .catch(() => {});
}

function useClipList() {
  const [list, setList] = useState(clips);
  useEffect(() => {
    listeners.add(setList);
    loadClipList();
    if (list !== clips) setList(clips);
    return () => listeners.delete(setList);
  }, []);
  return list;
}

// ---------- Matching ----------

const FILLER = new Set(['and', 'with', 'the', 'a', 'an', 'left', 'right', 'alternating', 'rep', 'set']);

// Same clean-up as api/get-exercise.js: lowercase, words only, plurals made singular.
const tokens = (s) =>
  String(s)
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .split(/[^a-z]+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));

// Returns the clip URL for an exercise name, or null if we don't have one.
export function getExerciseClipUrl(name, list = clips) {
  const words = tokens(name);
  if (!words.length) return null;
  for (const clip of list) {
    for (const need of clip.need) {
      if (!need.every((w) => words.includes(w))) continue;
      const allowed = new Set([...need, ...clip.ok]);
      if (words.every((w) => allowed.has(w))) return CLIP_BASE + clip.file;
    }
  }
  return null;
}

// ---------- Player ----------

// Looping, silent 3D demo of the exercise. Renders nothing if there's no clip.
export function ExerciseClip({ name, style }) {
  const list = useClipList();
  const url = getExerciseClipUrl(name, list);
  if (!url) return null;
  return <ClipPlayer key={url} url={url} style={style} />;
}

// Same box on every platform; capped so it doesn't fill a laptop screen.
const BOX = {
  width: '100%',
  maxWidth: 360,
  alignSelf: 'center',
  aspectRatio: 4 / 5,
  borderRadius: 16,
  overflow: 'hidden',
  backgroundColor: '#0d0b0a',
};

function ClipPlayer({ url, style }) {
  if (Platform.OS === 'web') return <WebClip url={url} style={style} />;
  return <NativeClip url={url} style={style} />;
}

// Web: a plain <video> tag. Browsers autoplay it reliably when muted + playsInline.
function WebClip({ url, style }) {
  return (
    <View style={[BOX, style]}>
      <video
        src={url}
        autoPlay
        loop
        muted
        playsInline
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
    </View>
  );
}

// iPhone / Android: expo-video.
// useCaching saves each clip on the phone after it plays once, so it loads
// instantly next time, even with weak or no signal.
function NativeClip({ url, style }) {
  const player = useVideoPlayer({ uri: url, useCaching: true }, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });

  return (
    <VideoView
      player={player}
      nativeControls={false}
      contentFit="cover"
      style={[BOX, style]}
    />
  );
}