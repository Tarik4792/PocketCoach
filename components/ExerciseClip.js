import { Platform, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';

// Public Supabase Storage bucket that holds the rendered 3D clips.
const CLIP_BASE =
  'https://dyrmiodwoobwicynsoih.supabase.co/storage/v1/object/public/exercise-videos/';

// Each clip lists the words an exercise name must contain, plus extra words that
// are still OK. Any other word (e.g. "knee", "jump", "goblet") means it's a
// different variation, so we show no clip rather than the wrong form.
const CLIPS = [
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
export function getExerciseClipUrl(name) {
  const words = tokens(name);
  if (!words.length) return null;
  for (const clip of CLIPS) {
    for (const need of clip.need) {
      if (!need.every((w) => words.includes(w))) continue;
      const allowed = new Set([...need, ...clip.ok]);
      if (words.every((w) => allowed.has(w))) return CLIP_BASE + clip.file;
    }
  }
  return null;
}

// Looping, silent 3D demo of the exercise. Renders nothing if there's no clip.
export function ExerciseClip({ name, style }) {
  const url = getExerciseClipUrl(name);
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

// iPhone / Android: expo-video (unchanged behavior).
function NativeClip({ url, style }) {
  const player = useVideoPlayer(url, (p) => {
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