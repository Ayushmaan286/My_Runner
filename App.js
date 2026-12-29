import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  StyleSheet,
  SafeAreaView,
  Linking,
  Animated,
  Platform,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'run-planner-v1';
// Put your repository link here
const GITHUB_URL = 'https://github.com/YOUR-USERNAME/YOUR-REPO';
const WORKOUT_TYPES = ['PUSH + RUN', 'PULL + RUN', 'RUN'];
const WORKOUT_GROUPS = ['PUSH', 'PULL'];
const DRAWER_W = 280;
const APP_VERSION = 'v2';
const MENU_ITEMS = [
  { key: 'home', label: 'Workout plan', icon: 'walk-outline' },
  { key: 'plan', label: 'Plan run', icon: 'calendar-outline' },
  { key: 'workout', label: 'Plan workout', icon: 'barbell-outline' },
];
const SCREENS = {
  home: { title: 'Run Planner', subtitle: 'Plan your week. Log every run.' },
  plan: { title: 'Plan run', subtitle: 'Plan every run of your week.' },
  workout: { title: 'Plan workout', subtitle: 'Build your PUSH and PULL exercise lists.' },
};

const emptyWorkouts = () => ({ PUSH: [], PULL: [] });
// which exercise list belongs to a day's workout type
const workoutKey = (type) => (type === 'PUSH + RUN' ? 'PUSH' : type === 'PULL + RUN' ? 'PULL' : null);

// "10,8,6" -> [10, 8, 6] (one number per set), or null if it is not valid
const parseReps = (str) => {
  const parts = str.trim().replace(/[,\s]+$/, '').split(',').map((x) => x.trim());
  if (parts.some((x) => !/^\d{1,3}$/.test(x) || +x < 1)) return null;
  return parts.map(Number);
};
// empty weight is allowed (bodyweight)
const parseWeight = (str) => {
  const t = str.trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d+([.,]\d+)?$/.test(t)) return { ok: false, value: null };
  return { ok: true, value: parseFloat(t.replace(',', '.')) };
};
const fmtWeight = (w) => (w == null ? 'bodyweight' : `${w} kg`);
const exLine = (e) => `${e.name} · ${fmtWeight(e.weight)} · ${e.reps.join(', ')}`;
// older saved exercises had "sets" and a single "reps" number
const normalizeEx = (e) => ({
  id: e.id,
  name: e.name,
  weight: e.weight == null ? null : e.weight,
  reps: Array.isArray(e.reps) ? e.reps : Array(e.sets || 1).fill(e.reps || 1),
});
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const C = {
  bg: '#0B0B0F',
  card: '#16161D',
  cardAlt: '#1D1D27',
  border: '#272733',
  text: '#F2F2F7',
  muted: '#8A8A9A',
  accent: '#FF5A36',
  green: '#34D399',
  blue: '#60A5FA',
  amber: '#FBBF24',
};

const emptyPlan = () =>
  DAYS.map(() => ({
    planned: null,
    type: null,
    done: false,
    distance: null,
    minutes: null,
    runId: null,
    workoutId: null,
  }));

// Monday = 0 ... Sunday = 6
const todayIndex = () => (new Date().getDay() + 6) % 7;

const fmtPace = (p) => {
  if (p == null || !isFinite(p)) return '--:--';
  let m = Math.floor(p);
  let s = Math.round((p - m) * 60);
  if (s === 60) { m += 1; s = 0; }
  return `${m}:${String(s).padStart(2, '0')}`;
};

const num = (v) => {
  const n = parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
};

const pad2 = (n) => String(n).padStart(2, '0');

// minutes (decimal) -> "HH:MM:SS"
const fmtTime = (minutes) => {
  const total = Math.round(minutes * 60);
  return `${pad2(Math.floor(total / 3600))}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`;
};

// "HH:MM:SS" -> minutes (decimal), or null if invalid or zero
const parseTime = (str) => {
  const m = /^(\d{2}):(\d{2}):(\d{2})$/.exec(str);
  if (!m) return null;
  const h = +m[1];
  const min = +m[2];
  const sec = +m[3];
  if (min > 59 || sec > 59) return null;
  const total = h * 3600 + min * 60 + sec;
  return total > 0 ? total / 60 : null;
};

// Keeps only digits and adds the colons while typing: 283000 -> 28:30:00
const maskTime = (text) => {
  const d = text.replace(/\D/g, '').slice(0, 6);
  return d.replace(/^(\d{2})(\d)/, '$1:$2').replace(/^(\d{2}:\d{2})(\d)/, '$1:$2');
};

// Returns a warning message if the time is not a valid HH:MM:SS, otherwise null
const timeError = (str) => {
  if (str === '') return null;
  if (!/^\d{2}:\d{2}:\d{2}$/.test(str)) return 'Time must be in HH:MM:SS format, e.g. 00:28:30';
  if (+str.slice(3, 5) > 59 || +str.slice(6, 8) > 59) return 'Minutes and seconds must be 59 or less';
  if (parseTime(str) == null) return 'Time must be greater than 00:00:00';
  return null;
};

// Is this plan day showing this run? (runs saved before v1.1 have no runId, so match by values)
const isLinked = (x, i, run) =>
  x.done &&
  (x.runId === run.id ||
    (x.runId == null &&
      DAYS[i] === run.day &&
      x.distance === run.distance &&
      x.minutes === run.minutes &&
      Date.now() - new Date(run.date).getTime() < 7 * 24 * 60 * 60 * 1000));

export default function App() {
  const [plan, setPlan] = useState(emptyPlan());
  const [history, setHistory] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [modal, setModal] = useState(null); // { type: 'plan' | 'log', day } or { type: 'edit' | 'delete', runId }
  const [distInput, setDistInput] = useState('');
  const [timeInput, setTimeInput] = useState('');
  const [typeInput, setTypeInput] = useState('RUN');
  const [workouts, setWorkouts] = useState(emptyWorkouts());
  const [screen, setScreen] = useState('home'); // 'home' | 'plan' | 'workout'
  const [menuOpen, setMenuOpen] = useState(false);
  const [workoutLogs, setWorkoutLogs] = useState([]);
  const [wRows, setWRows] = useState([]); // rows in the workout log form: { name, weight, reps }

  // Load saved data
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const data = JSON.parse(raw);
          if (data.plan) setPlan(data.plan);
          if (data.history) setHistory(data.history);
          if (data.workouts) {
            const w = { ...emptyWorkouts(), ...data.workouts };
            setWorkouts({ PUSH: w.PUSH.map(normalizeEx), PULL: w.PULL.map(normalizeEx) });
          }
          if (data.workoutLogs) setWorkoutLogs(data.workoutLogs);
        }
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  // Save on change
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ plan, history, workouts, workoutLogs })).catch(() => {});
  }, [plan, history, workouts, workoutLogs, loaded]);

  const stats = useMemo(() => {
    if (!history.length) return null;
    const paces = history.map((r) => r.pace);
    const totalKm = history.reduce((a, r) => a + r.distance, 0);
    const totalMin = history.reduce((a, r) => a + r.minutes, 0);
    return {
      fastest: Math.min(...paces),
      slowest: Math.max(...paces),
      average: totalMin / totalKm, // distance-weighted average pace
      totalKm,
      runs: history.length,
    };
  }, [history]);

  const plannedKm = plan.reduce((a, d) => a + (d.planned || 0), 0);
  const doneKm = plan.reduce((a, d) => a + (d.done ? d.distance || 0 : 0), 0);
  const doneCount = plan.filter((d) => d.done).length;
  const plannedCount = plan.filter((d) => d.planned != null).length;
  const progress = plannedKm > 0 ? Math.min(doneKm / plannedKm, 1) : 0;
  // push/pull workouts logged this week (linked to this week's plan days)
  const weekLogs = plan.map((d) => (d.workoutId ? workoutLogs.find((l) => l.id === d.workoutId) : null)).filter(Boolean);
  const doneOf = (g) => weekLogs.filter((l) => l.group === g).length;
  const plannedOf = (g) => plan.filter((d) => d.planned != null && workoutKey(d.type) === g).length;

  const openPlan = (day) => {
    setDistInput(plan[day].planned != null ? String(plan[day].planned) : '');
    setTypeInput(plan[day].type || 'RUN');
    setModal({ type: 'plan', day });
  };

  const openLog = (day) => {
    setDistInput(plan[day].planned != null ? String(plan[day].planned) : '');
    setTimeInput('');
    setModal({ type: 'log', day });
  };

  const openEdit = (r) => {
    setDistInput(String(r.distance));
    setTimeInput(fmtTime(r.minutes));
    setModal({ type: 'edit', runId: r.id });
  };

  const openDelete = (r) => setModal({ type: 'delete', runId: r.id });

  const confirmDelete = () => {
    const run = history.find((r) => r.id === modal.runId);
    if (run) {
      // if this run is still showing in this week's plan, reopen that day so it can be logged again
      setPlan((p) =>
        p.map((x, i) =>
          isLinked(x, i, run) ? { ...x, done: false, distance: null, minutes: null, runId: null } : x
        )
      );
      setHistory((h) => h.filter((r) => r.id !== run.id));
    }
    closeModal();
  };

  const closeModal = () => setModal(null);

  const savePlan = () => {
    const d = num(distInput);
    setPlan((p) =>
      p.map((x, i) =>
        i === modal.day
          ? { ...x, planned: d && d > 0 ? d : null, type: d && d > 0 ? typeInput : null }
          : x
      )
    );
    closeModal();
  };

  const clearDay = () => {
    setPlan((p) => p.map((x, i) => (i === modal.day ? { ...x, planned: null, type: null } : x)));
    closeModal();
  };

  const saveLog = () => {
    const d = num(distInput);
    const t = parseTime(timeInput);
    if (!d || d <= 0 || !t) return;

    if (modal.type === 'edit') {
      const id = modal.runId;
      const old = history.find((r) => r.id === id);
      if (old) {
        setPlan((p) =>
          p.map((x, i) => (isLinked(x, i, old) ? { ...x, distance: d, minutes: t, runId: id } : x))
        );
        setHistory((h) => h.map((r) => (r.id === id ? { ...r, distance: d, minutes: t, pace: t / d } : r)));
      }
      closeModal();
      return;
    }

    const day = modal.day;
    const run = {
      id: String(Date.now()),
      day: DAYS[day],
      type: plan[day].type || 'RUN',
      date: new Date().toISOString(),
      distance: d,
      minutes: t,
      pace: t / d,
    };
    setHistory((h) => [run, ...h]);
    setPlan((p) =>
      p.map((x, i) => (i === day ? { ...x, done: true, distance: d, minutes: t, runId: run.id } : x))
    );
    closeModal();
  };

  const newWeek = () => setPlan(emptyPlan());

  const logValid = num(distInput) > 0 && parseTime(timeInput) != null;
  const timeErr = timeError(timeInput);
  const deleteRun = modal && modal.type === 'delete' ? history.find((r) => r.id === modal.runId) : null;
  const deleteLog = modal && modal.type === 'wdelete' ? workoutLogs.find((l) => l.id === modal.logId) : null;

  // ---- workout logging ----
  // exId = the id of the exercise in the plan list, so edits can be written back to it
  const toRow = (e) => ({
    exId: e.exId || e.id,
    name: e.name,
    weight: e.weight == null ? '' : String(e.weight),
    reps: e.reps.join(','),
  });
  const openWorkoutLog = (day) => {
    const group = workoutKey(plan[day].type);
    setWRows((workouts[group] || []).map(toRow));
    setModal({ type: 'wlog', day, group });
  };
  const openWorkoutEdit = (l) => {
    setWRows(l.exercises.map(toRow));
    setModal({ type: 'wedit', logId: l.id, group: l.group });
  };
  const openWorkoutDelete = (l) => setModal({ type: 'wdelete', logId: l.id });
  const setRow = (i, key, v) => setWRows((r) => r.map((x, j) => (j === i ? { ...x, [key]: v } : x)));

  // an empty reps box means the exercise was skipped
  const wStatuses = wRows.map((r) => {
    const skip = r.reps.trim() === '';
    const reps = skip ? null : parseReps(r.reps);
    const w = parseWeight(r.weight);
    return { skip, reps, repsOk: skip || !!reps, weight: w.value, weightOk: w.ok };
  });
  const wValid =
    wRows.length > 0 && wStatuses.every((x) => x.repsOk && x.weightOk) && wStatuses.some((x) => !x.skip);

  const saveWorkout = () => {
    if (!wValid) return;
    const exercises = wRows
      .map((r, i) => ({
        exId: r.exId,
        name: r.name,
        weight: wStatuses[i].weight,
        reps: wStatuses[i].reps,
        skip: wStatuses[i].skip,
      }))
      .filter((x) => !x.skip)
      .map(({ exId, name, weight, reps }) => ({ exId, name, weight, reps }));
    if (modal.type === 'wedit') {
      setWorkoutLogs((l) => l.map((x) => (x.id === modal.logId ? { ...x, exercises } : x)));
      // editing a logged workout also updates the same exercises in the Plan workout list
      setWorkouts((all) => ({
        ...all,
        [modal.group]: all[modal.group].map((pe) => {
          const ed = exercises.find((x) => (x.exId ? x.exId === pe.id : x.name === pe.name));
          return ed ? { ...pe, weight: ed.weight, reps: ed.reps } : pe;
        }),
      }));
    } else {
      const log = {
        id: String(Date.now()),
        date: new Date().toISOString(),
        day: DAYS[modal.day],
        group: modal.group,
        exercises,
      };
      setWorkoutLogs((l) => [log, ...l]);
      setPlan((p) => p.map((x, i) => (i === modal.day ? { ...x, workoutId: log.id } : x)));
    }
    closeModal();
  };

  const confirmWorkoutDelete = () => {
    setPlan((p) => p.map((x) => (x.workoutId === modal.logId ? { ...x, workoutId: null } : x)));
    setWorkoutLogs((l) => l.filter((x) => x.id !== modal.logId));
    closeModal();
  };

  // one day card. mode 'log' = main screen (Log run / Log workout buttons), 'plan' = Plan run screen (Plan/Edit button)
  const renderDay = (i, mode, label) => {
    const d = plan[i];
    const isToday = i === todayIndex();
    const group = d.planned != null ? workoutKey(d.type) : null;
    const exercises = (group && workouts[group]) || [];
    return (
      <View key={DAYS[i]} style={[s.dayCard, isToday && s.dayToday]}>
        {label && <Text style={[s.dayLabel, isToday && { color: C.accent }]}>{label.toUpperCase()}</Text>}
        <View style={s.rowBetween}>
          <View style={{ flex: 1 }}>
            <View style={s.row}>
              <Text style={s.dayName}>{DAYS[i]}</Text>
              {d.planned != null && <Text style={s.typeTag}>{d.type || 'RUN'}</Text>}
              {!label && isToday && <Text style={s.todayTag}>TODAY</Text>}
            </View>
            {d.done ? (
              <Text style={s.doneText}>
                ✓ {d.distance} km in {fmtTime(d.minutes)} · {fmtPace(d.minutes / d.distance)} /km
              </Text>
            ) : d.planned != null ? (
              <Text style={s.plannedText}>Planned: {d.planned} km</Text>
            ) : (
              <Text style={s.muted}>Rest day</Text>
            )}
            {group && d.workoutId && <Text style={s.doneText}>✓ {group} workout logged</Text>}
            {exercises.length > 0 && (
              <View style={s.exList}>
                {exercises.map((e) => (
                  <Text key={e.id} style={s.exLine}>
                    • {exLine(e)}
                  </Text>
                ))}
              </View>
            )}
          </View>

          {mode === 'plan' ? (
            d.done ? (
              <View style={s.donePill}>
                <Text style={s.donePillText}>Run done</Text>
              </View>
            ) : (
              <TouchableOpacity style={s.ghostBtn} onPress={() => openPlan(i)}>
                <Text style={s.ghostBtnText}>{d.planned != null ? 'Edit' : 'Plan'}</Text>
              </TouchableOpacity>
            )
          ) : (
            <View style={{ alignItems: 'flex-end' }}>
              {d.done ? (
                <View style={s.donePill}>
                  <Text style={s.donePillText}>Run done</Text>
                </View>
              ) : (
                d.planned != null && (
                  <TouchableOpacity style={s.primaryBtn} onPress={() => openLog(i)}>
                    <Text style={s.primaryBtnText}>Log run</Text>
                  </TouchableOpacity>
                )
              )}
              {group &&
                (d.workoutId ? (
                  <>
                    <View style={[s.donePill, { marginTop: 6 }]}>
                      <Text style={s.donePillText}>Workout done</Text>
                    </View>
                    <TouchableOpacity
                      style={s.ghostBtn}
                      onPress={() => {
                        const log = workoutLogs.find((l) => l.id === d.workoutId);
                        if (log) openWorkoutEdit(log);
                      }}
                    >
                      <Text style={s.ghostBtnText}>Edit workout</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity style={s.outlineBtn} onPress={() => openWorkoutLog(i)}>
                    <Text style={s.outlineBtnText}>Log workout</Text>
                  </TouchableOpacity>
                ))}
            </View>
          )}
        </View>
      </View>
    );
  };

  const t = todayIndex();
  const schedule = [
    { label: 'Today', idx: t },
    { label: 'Tomorrow', idx: t + 1 },
  ];

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar style="light" />
      <View style={s.topBar}>
        <View style={s.topBarInner}>
          <TouchableOpacity
            style={s.iconBtn}
            onPress={() => setMenuOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Open menu"
          >
            <Ionicons name="menu" size={26} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={s.iconBtn}
            onPress={() => Linking.openURL(GITHUB_URL)}
            accessibilityRole="link"
            accessibilityLabel="Open the GitHub repository"
          >
            <Ionicons name="logo-github" size={26} color={C.text} />
          </TouchableOpacity>
        </View>
      </View>
      <ScrollView contentContainerStyle={s.container}>
        <View style={s.wrap}>
          <View style={s.titleRow}>
            <Text style={s.title}>{SCREENS[screen].title}</Text>
            {screen === 'home' && <Text style={s.versionTag}>{APP_VERSION}</Text>}
          </View>
          <Text style={s.subtitle}>{SCREENS[screen].subtitle}</Text>

          {screen === 'home' && (
          <>

          {/* Week summary */}
          <View style={s.card}>
            <View style={s.row}>
              <Ring progress={progress} color={progress >= 1 ? C.green : C.accent}>
                <Text style={s.ringPct}>{Math.round(progress * 100)}%</Text>
                <Text style={s.ringSub}>of plan</Text>
              </Ring>
              <View style={{ flex: 1, marginLeft: 18 }}>
                <Text style={s.cardLabel}>THIS WEEK</Text>
                <Text style={[s.big, { fontSize: 30 }]}>
                  {doneKm.toFixed(1)}
                  <Text style={s.bigUnit}> / {plannedKm.toFixed(1)} km</Text>
                </Text>
                <Text style={s.muted}>
                  {doneCount}/{plannedCount} runs done
                </Text>
              </View>
            </View>
          </View>

          {/* Push / pull done this week */}
          <Text style={s.section}>Workouts done this week</Text>
          <View style={s.statsRow}>
            <StatBox label="PUSH" value={String(doneOf('PUSH'))} sub={`of ${plannedOf('PUSH')} planned`} color={C.accent} />
            <StatBox label="PULL" value={String(doneOf('PULL'))} sub={`of ${plannedOf('PULL')} planned`} color={C.blue} />
          </View>

          {/* Pace stats */}
          <Text style={s.section}>Pace stats</Text>
          <View style={s.statsRow}>
            <StatBox label="Fastest" value={stats ? fmtPace(stats.fastest) : '--:--'} color={C.green} />
            <StatBox label="Average" value={stats ? fmtPace(stats.average) : '--:--'} color={C.blue} />
            <StatBox label="Slowest" value={stats ? fmtPace(stats.slowest) : '--:--'} color={C.amber} />
          </View>
          <Text style={s.hint}>
            min/km{stats ? ` · ${stats.runs} run${stats.runs > 1 ? 's' : ''} · ${stats.totalKm.toFixed(1)} km total` : ' · log a run to see your stats'}
          </Text>

          {/* Workout plan: today and tomorrow */}
          <View style={s.rowBetween}>
            <Text style={s.section}>Workout plan</Text>
            <TouchableOpacity onPress={() => setScreen('plan')}>
              <Text style={s.linkText}>Plan runs ›</Text>
            </TouchableOpacity>
          </View>
          {schedule.map(({ label, idx }) =>
            idx >= 0 && idx <= 6 ? (
              renderDay(idx, 'log', label)
            ) : (
              <View key={label} style={s.dayCard}>
                <Text style={s.dayLabel}>{label.toUpperCase()}</Text>
                <Text style={s.dayName}>{DAYS[((idx % 7) + 7) % 7]}</Text>
                <Text style={s.muted}>Next week · not in this week's plan</Text>
              </View>
            )
          )}

          {/* Completed runs */}
          <Text style={s.section}>Completed runs</Text>
          {history.length === 0 ? (
            <View style={s.card}>
              <Text style={s.muted}>No runs yet. Plan your runs in Plan run, then tap “Log run” here after you finish.</Text>
            </View>
          ) : (
            history.map((r) => (
              <View key={r.id} style={s.runRow}>
                <View style={s.runTop}>
                  <View>
                    <Text style={s.runTitle}>{r.distance} km</Text>
                    <Text style={s.muted}>
                      {r.type ? `${r.type} · ` : ''}{r.day} · {new Date(r.date).toLocaleDateString()}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={s.runTitle}>{fmtPace(r.pace)} /km</Text>
                    <Text style={s.muted}>{fmtTime(r.minutes)}</Text>
                  </View>
                </View>
                <View style={s.runActions}>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openEdit(r)}>
                    <Text style={s.ghostBtnText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openDelete(r)}>
                    <Text style={[s.ghostBtnText, { color: '#F87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}

          {/* Completed workouts */}
          <Text style={s.section}>Completed workouts</Text>
          {workoutLogs.length === 0 ? (
            <View style={s.card}>
              <Text style={s.muted}>No workouts yet. Tap “Log workout” on a PUSH or PULL day after you train.</Text>
            </View>
          ) : (
            workoutLogs.map((l) => (
              <View key={l.id} style={s.runRow}>
                <View style={s.runTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.runTitle}>{l.group} workout</Text>
                    <Text style={s.muted}>
                      {l.day} · {new Date(l.date).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text style={s.muted}>
                    {l.exercises.length} exercise{l.exercises.length === 1 ? '' : 's'}
                  </Text>
                </View>
                <View style={s.exList}>
                  {l.exercises.map((e, k) => (
                    <Text key={k} style={s.exLine}>
                      • {exLine(e)}
                    </Text>
                  ))}
                </View>
                <View style={s.runActions}>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openWorkoutEdit(l)}>
                    <Text style={s.ghostBtnText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openWorkoutDelete(l)}>
                    <Text style={[s.ghostBtnText, { color: '#F87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
          </>
          )}

          {screen === 'plan' && (
            <>
              <View style={s.card}>
                <View style={s.rowBetween}>
                  <Text style={s.cardLabel}>PLANNED THIS WEEK</Text>
                  <Text style={s.muted}>
                    {plannedCount} run{plannedCount === 1 ? '' : 's'} · {doneCount} done
                  </Text>
                </View>
                <Text style={s.big}>
                  {plannedKm.toFixed(1)}
                  <Text style={s.bigUnit}> km</Text>
                </Text>
              </View>

              <Text style={s.section}>Weekly plan</Text>
              {DAYS.map((_, i) => renderDay(i, 'plan'))}

              <TouchableOpacity style={s.resetBtn} onPress={newWeek}>
                <Text style={s.resetText}>Start a new week</Text>
              </TouchableOpacity>
              <Text style={s.hint}>Starting a new week clears the plan but keeps your run history and stats.</Text>
            </>
          )}

          {screen === 'workout' && <WorkoutScreen workouts={workouts} setWorkouts={setWorkouts} />}
        </View>
      </ScrollView>

      <Drawer
        open={menuOpen}
        screen={screen}
        onSelect={(key) => {
          setScreen(key);
          setMenuOpen(false);
        }}
        onClose={() => setMenuOpen(false)}
      />

      {/* Modal */}
      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={closeModal}>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            {modal && modal.type === 'plan' && (
              <>
                <Text style={s.modalTitle}>Plan {DAYS[modal.day]}</Text>
                <Text style={s.label}>Workout</Text>
                <View style={s.typeRow}>
                  {WORKOUT_TYPES.map((t) => (
                    <TouchableOpacity
                      key={t}
                      style={[s.typeChip, typeInput === t && s.typeChipOn]}
                      onPress={() => setTypeInput(t)}
                    >
                      <Text style={[s.typeChipText, typeInput === t && s.typeChipTextOn]}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={s.label}>Run distance (km)</Text>
                <TextInput
                  style={s.input}
                  value={distInput}
                  onChangeText={setDistInput}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 5"
                  placeholderTextColor={C.muted}
                  autoFocus
                />
                <View style={s.modalActions}>
                  {plan[modal.day].planned != null && (
                    <TouchableOpacity style={s.ghostBtn} onPress={clearDay}>
                      <Text style={[s.ghostBtnText, { color: '#F87171' }]}>Make rest day</Text>
                    </TouchableOpacity>
                  )}
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={closeModal}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.primaryBtn} onPress={savePlan}>
                    <Text style={s.primaryBtnText}>Save</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {modal && (modal.type === 'log' || modal.type === 'edit') && (
              <>
                <Text style={s.modalTitle}>{modal.type === 'edit' ? 'Edit run' : 'How much did you run?'}</Text>
                <Text style={s.label}>Distance (km)</Text>
                <TextInput
                  style={s.input}
                  value={distInput}
                  onChangeText={setDistInput}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 5.2"
                  placeholderTextColor={C.muted}
                  autoFocus
                />
                <Text style={s.label}>Time (HH:MM:SS)</Text>
                <TextInput
                  style={[s.input, timeErr && s.inputError]}
                  value={timeInput}
                  onChangeText={(t) => setTimeInput(maskTime(t))}
                  keyboardType="number-pad"
                  placeholder="00:28:30"
                  placeholderTextColor={C.muted}
                  maxLength={8}
                />
                {timeErr ? (
                  <Text style={s.error}>⚠ {timeErr}</Text>
                ) : (
                  timeInput === '' && <Text style={s.hint}>Format: HH:MM:SS, e.g. 00:28:30</Text>
                )}
                {logValid && (
                  <Text style={s.preview}>
                    Pace: {fmtPace(parseTime(timeInput) / num(distInput))} /km
                  </Text>
                )}
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={closeModal}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.primaryBtn, !logValid && { opacity: 0.4 }]}
                    onPress={saveLog}
                    disabled={!logValid}
                  >
                    <Text style={s.primaryBtnText}>{modal.type === 'edit' ? 'Save changes' : 'Save run'}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {modal && modal.type === 'delete' && deleteRun && (
              <>
                <Text style={s.modalTitle}>Delete this run?</Text>
                <Text style={s.muted}>
                  {deleteRun.distance} km in {fmtTime(deleteRun.minutes)} on {deleteRun.day},{' '}
                  {new Date(deleteRun.date).toLocaleDateString()}. This can't be undone.
                </Text>
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={closeModal}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.primaryBtn, { backgroundColor: '#EF4444' }]}
                    onPress={confirmDelete}
                  >
                    <Text style={s.primaryBtnText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {modal && (modal.type === 'wlog' || modal.type === 'wedit') && (
              <>
                <Text style={s.modalTitle}>
                  {modal.type === 'wedit' ? `Edit ${modal.group} workout` : `Log ${modal.group} workout`}
                </Text>
                {wRows.length === 0 ? (
                  <Text style={s.muted}>
                    You haven't added any {modal.group} exercises yet. Add them in Plan workout first.
                  </Text>
                ) : (
                  <>
                    <Text style={s.hint}>
                      {modal.type === 'wedit'
                        ? 'Change the weight or reps. Saving also updates these exercises in your Plan workout list. Leave reps empty to remove an exercise from this log.'
                        : 'Change the weight or reps to what you actually did. Leave reps empty to skip an exercise.'}
                    </Text>
                    <ScrollView style={s.wlogScroll}>
                      {wRows.map((r, i) => (
                        <View key={i} style={s.wlogRow}>
                          <Text style={s.wlogName}>{r.name}</Text>
                          <View style={s.typeRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={s.label}>Total weight (kg)</Text>
                              <TextInput
                                style={[s.input, !wStatuses[i].weightOk && s.inputError]}
                                value={r.weight}
                                onChangeText={(t) => setRow(i, 'weight', t.replace(/[^\d.,]/g, ''))}
                                keyboardType="decimal-pad"
                                placeholder="e.g. 40"
                                placeholderTextColor={C.muted}
                              />
                            </View>
                            <View style={{ flex: 1.4 }}>
                              <Text style={s.label}>Reps (set1,set2,set3)</Text>
                              <TextInput
                                style={[s.input, !wStatuses[i].repsOk && s.inputError]}
                                value={r.reps}
                                onChangeText={(t) => setRow(i, 'reps', t.replace(/[^\d,\s]/g, ''))}
                                keyboardType="numbers-and-punctuation"
                                placeholder="e.g. 10,8,6"
                                placeholderTextColor={C.muted}
                              />
                            </View>
                          </View>
                          {!wStatuses[i].repsOk && (
                            <Text style={s.error}>⚠ Reps must be numbers separated by commas, e.g. 10,8,6</Text>
                          )}
                          {!wStatuses[i].weightOk && <Text style={s.error}>⚠ Weight must be a number</Text>}
                        </View>
                      ))}
                    </ScrollView>
                  </>
                )}
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={closeModal}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  {wRows.length === 0 ? (
                    <TouchableOpacity
                      style={s.primaryBtn}
                      onPress={() => {
                        setScreen('workout');
                        closeModal();
                      }}
                    >
                      <Text style={s.primaryBtnText}>Open Plan workout</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={[s.primaryBtn, !wValid && { opacity: 0.4 }]}
                      onPress={saveWorkout}
                      disabled={!wValid}
                    >
                      <Text style={s.primaryBtnText}>{modal.type === 'wedit' ? 'Save changes' : 'Save workout'}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            )}

            {modal && modal.type === 'wdelete' && deleteLog && (
              <>
                <Text style={s.modalTitle}>Delete this workout?</Text>
                <Text style={s.muted}>
                  {deleteLog.group} workout on {deleteLog.day}, {new Date(deleteLog.date).toLocaleDateString()} (
                  {deleteLog.exercises.length} exercise{deleteLog.exercises.length === 1 ? '' : 's'}). This can't be
                  undone.
                </Text>
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={closeModal}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.primaryBtn, { backgroundColor: '#EF4444' }]}
                    onPress={confirmWorkoutDelete}
                  >
                    <Text style={s.primaryBtnText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// Left sliding menu
function Drawer({ open, screen, onSelect, onClose }) {
  const anim = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) setMounted(true);
    Animated.timing(anim, { toValue: open ? 1 : 0, duration: 220, useNativeDriver: false }).start(
      ({ finished }) => {
        if (finished && !open) setMounted(false);
      }
    );
  }, [open]);

  if (!mounted) return null;

  const translateX = anim.interpolate({ inputRange: [0, 1], outputRange: [-DRAWER_W, 0] });

  return (
    <View style={s.drawerRoot}>
      <Animated.View style={[s.scrim, { opacity: anim }]}>
        <TouchableOpacity
          style={{ flex: 1 }}
          activeOpacity={1}
          onPress={onClose}
          accessibilityLabel="Close menu"
        />
      </Animated.View>
      <Animated.View style={[s.drawer, { transform: [{ translateX }] }]}>
        <View style={s.drawerHead}>
          <View style={s.row}>
            <Text style={s.drawerTitle}>Run Planner</Text>
            <Text style={[s.versionTag, { marginBottom: 0, marginLeft: 8 }]}>{APP_VERSION}</Text>
          </View>
          <TouchableOpacity style={s.drawerClose} onPress={onClose} accessibilityLabel="Close menu">
            <Ionicons name="close" size={22} color={C.muted} />
          </TouchableOpacity>
        </View>
        {MENU_ITEMS.map((item) => {
          const active = screen === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[s.menuItem, active && s.menuItemOn]}
              onPress={() => onSelect(item.key)}
            >
              <Ionicons name={item.icon} size={22} color={active ? C.accent : C.muted} />
              <Text style={[s.menuText, active && s.menuTextOn]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </Animated.View>
    </View>
  );
}

// Plan workout screen: exercise lists for PUSH and PULL (name, total weight, reps for each set)
function WorkoutScreen({ workouts, setWorkouts }) {
  const [modal, setModal] = useState(null); // { mode: 'add' | 'edit' | 'delete', group, id }
  const [name, setName] = useState('');
  const [weight, setWeight] = useState('');
  const [repsText, setRepsText] = useState('');

  const reps = parseReps(repsText);
  const w = parseWeight(weight);
  const valid = name.trim().length > 0 && !!reps && w.ok;
  const repsErr = repsText.trim() !== '' && !reps;

  const openAdd = (group) => {
    setName('');
    setWeight('');
    setRepsText('');
    setModal({ mode: 'add', group });
  };
  const openEdit = (group, e) => {
    setName(e.name);
    setWeight(e.weight == null ? '' : String(e.weight));
    setRepsText(e.reps.join(','));
    setModal({ mode: 'edit', group, id: e.id });
  };
  const openDelete = (group, e) => setModal({ mode: 'delete', group, id: e.id });
  const close = () => setModal(null);

  const save = () => {
    if (!valid) return;
    const item = { name: name.trim(), weight: w.value, reps };
    setWorkouts((all) => ({
      ...all,
      [modal.group]:
        modal.mode === 'edit'
          ? all[modal.group].map((e) => (e.id === modal.id ? { ...e, ...item } : e))
          : [...all[modal.group], { id: String(Date.now()), ...item }],
    }));
    close();
  };

  const remove = () => {
    setWorkouts((all) => ({ ...all, [modal.group]: all[modal.group].filter((e) => e.id !== modal.id) }));
    close();
  };

  const delEx = modal && modal.mode === 'delete' ? workouts[modal.group].find((e) => e.id === modal.id) : null;

  return (
    <>
      {WORKOUT_GROUPS.map((g) => (
        <View key={g}>
          <Text style={s.section}>{g} exercises</Text>
          {workouts[g].length === 0 ? (
            <View style={s.card}>
              <Text style={s.muted}>No exercises yet. Add your first {g} exercise below.</Text>
            </View>
          ) : (
            workouts[g].map((e) => (
              <View key={e.id} style={s.runRow}>
                <View style={s.runTop}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={s.runTitle}>{e.name}</Text>
                    <Text style={s.muted}>
                      {e.reps.length} set{e.reps.length === 1 ? '' : 's'} · {e.reps.join(', ')} reps
                    </Text>
                  </View>
                  {e.weight == null ? (
                    <Text style={s.muted}>bodyweight</Text>
                  ) : (
                    <Text style={s.exBig}>{e.weight} kg</Text>
                  )}
                </View>
                <View style={s.runActions}>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openEdit(g, e)}>
                    <Text style={s.ghostBtnText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.ghostBtn} onPress={() => openDelete(g, e)}>
                    <Text style={[s.ghostBtnText, { color: '#F87171' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
          <TouchableOpacity style={s.addBtn} onPress={() => openAdd(g)}>
            <Text style={s.addBtnText}>+ Add exercise</Text>
          </TouchableOpacity>
        </View>
      ))}
      <Text style={s.hint}>
        Days planned as PUSH + RUN or PULL + RUN show the matching list on the Workout plan and Plan run screens.
        Tap “Log workout” on a day to record what you actually lifted. Editing a logged workout also updates
        these lists.
      </Text>

      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={close}>
        <View style={s.overlay}>
          <View style={s.modalCard}>
            {modal && modal.mode !== 'delete' && (
              <>
                <Text style={s.modalTitle}>
                  {modal.mode === 'edit' ? 'Edit exercise' : `Add ${modal.group} exercise`}
                </Text>
                <Text style={s.label}>Exercise</Text>
                <TextInput
                  style={s.input}
                  value={name}
                  onChangeText={setName}
                  placeholder="e.g. Bench press"
                  placeholderTextColor={C.muted}
                  autoFocus
                />
                <Text style={s.label}>Total weight (kg)</Text>
                <TextInput
                  style={[s.input, !w.ok && s.inputError]}
                  value={weight}
                  onChangeText={(t) => setWeight(t.replace(/[^\d.,]/g, ''))}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 40 (empty for bodyweight)"
                  placeholderTextColor={C.muted}
                />
                {!w.ok && <Text style={s.error}>⚠ Weight must be a number</Text>}
                <Text style={s.label}>Reps for each set (set1,set2,set3)</Text>
                <TextInput
                  style={[s.input, repsErr && s.inputError]}
                  value={repsText}
                  onChangeText={(t) => setRepsText(t.replace(/[^\d,\s]/g, ''))}
                  keyboardType="numbers-and-punctuation"
                  placeholder="e.g. 10,8,6"
                  placeholderTextColor={C.muted}
                />
                {repsErr && <Text style={s.error}>⚠ Reps must be numbers separated by commas, e.g. 10,8,6</Text>}
                {reps && (
                  <Text style={s.preview}>
                    {reps.length} set{reps.length === 1 ? '' : 's'}: {reps.join(', ')} reps
                  </Text>
                )}
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={close}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.primaryBtn, !valid && { opacity: 0.4 }]}
                    onPress={save}
                    disabled={!valid}
                  >
                    <Text style={s.primaryBtnText}>{modal.mode === 'edit' ? 'Save changes' : 'Add'}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {modal && modal.mode === 'delete' && delEx && (
              <>
                <Text style={s.modalTitle}>Delete this exercise?</Text>
                <Text style={s.muted}>
                  {exLine(delEx)} will be removed from your {modal.group} list.
                </Text>
                <View style={s.modalActions}>
                  <View style={{ flex: 1 }} />
                  <TouchableOpacity style={s.ghostBtn} onPress={close}>
                    <Text style={s.ghostBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.primaryBtn, { backgroundColor: '#EF4444' }]} onPress={remove}>
                    <Text style={s.primaryBtnText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

function StatBox({ label, value, color, sub }) {
  return (
    <View style={s.statBox}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={[s.statValue, { color }]}>{value}</Text>
      {sub ? <Text style={s.statSub}>{sub}</Text> : null}
    </View>
  );
}

// Circular progress ring made of 100 small rotated segments (no extra libraries needed)
function Ring({ size = 120, thickness = 11, progress = 0, color = C.accent, children }) {
  const N = 100;
  const R = (size - thickness) / 2;
  const segW = (2 * Math.PI * R) / N + 1;
  const filled = Math.round(Math.min(Math.max(progress, 0), 1) * N);
  const segments = [];
  for (let i = 0; i < N; i++) {
    segments.push(
      <View
        key={i}
        style={{
          position: 'absolute',
          left: size / 2 - segW / 2,
          top: size / 2 - thickness / 2,
          width: segW,
          height: thickness,
          borderRadius: 1,
          backgroundColor: i < filled ? color : C.border,
          transform: [{ rotate: `${(i * 360) / N}deg` }, { translateY: -R }],
        }}
      />
    );
  }
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {segments}
      <View style={{ alignItems: 'center' }}>{children}</View>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  container: { paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center' },
  wrap: { width: '100%', maxWidth: 560 },
  topBar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, alignItems: 'center' },
  topBarInner: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerRoot: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50 },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)' },
  drawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: DRAWER_W,
    backgroundColor: C.card,
    borderRightWidth: 1,
    borderRightColor: C.border,
    paddingTop: 24,
    paddingHorizontal: 14,
  },
  drawerHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  drawerTitle: { color: C.text, fontSize: 22, fontWeight: '800' },
  drawerClose: { padding: 6 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginBottom: 6,
  },
  menuItemOn: { backgroundColor: 'rgba(255,90,54,0.15)' },
  menuText: { color: C.muted, fontSize: 16, fontWeight: '700', marginLeft: 14 },
  menuTextOn: { color: C.accent },
  exBig: { color: C.blue, fontSize: 20, fontWeight: '800' },
  addBtn: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.border,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 2,
  },
  addBtnText: { color: C.text, fontWeight: '700' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-end' },
  versionTag: {
    color: C.muted,
    fontSize: 11,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginLeft: 10,
    marginBottom: 8,
    overflow: 'hidden',
  },
  ringPct: { color: C.text, fontSize: 26, fontWeight: '800' },
  ringSub: { color: C.muted, fontSize: 11, fontWeight: '600', marginTop: 1 },
  dayLabel: { color: C.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 6 },
  linkText: { color: C.accent, fontSize: 14, fontWeight: '700', marginTop: 16 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: C.accent,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 6,
  },
  outlineBtnText: { color: C.accent, fontWeight: '800', fontSize: 14 },
  wlogScroll: { maxHeight: 340, marginTop: 8, ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}) },
  wlogRow: { marginBottom: 14, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: C.border },
  wlogName: { color: C.text, fontSize: 16, fontWeight: '800', marginTop: 8 },
  exList: { marginTop: 8 },
  exLine: { color: C.muted, fontSize: 13, marginTop: 2 },
  typeRow: { flexDirection: 'row', gap: 8 },
  typeChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.cardAlt,
    alignItems: 'center',
  },
  typeChipOn: { borderColor: C.accent, backgroundColor: 'rgba(255,90,54,0.15)' },
  typeChipText: { color: C.muted, fontSize: 12, fontWeight: '700' },
  typeChipTextOn: { color: C.accent },
  typeTag: {
    color: C.blue,
    fontSize: 10,
    fontWeight: '800',
    marginLeft: 8,
    letterSpacing: 0.5,
  },
  title: { color: C.text, fontSize: 32, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 15, marginTop: 2, marginBottom: 20 },
  section: { color: C.text, fontSize: 18, fontWeight: '700', marginTop: 26, marginBottom: 10 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: C.border },
  cardLabel: { color: C.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  big: { color: C.text, fontSize: 40, fontWeight: '800', marginTop: 6 },
  bigUnit: { color: C.muted, fontSize: 18, fontWeight: '600' },
  barBg: { height: 8, backgroundColor: C.cardAlt, borderRadius: 4, marginTop: 12, overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: C.accent, borderRadius: 4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  muted: { color: C.muted, fontSize: 14 },
  hint: { color: C.muted, fontSize: 12, marginTop: 8 },
  statsRow: { flexDirection: 'row', gap: 10 },
  statBox: {
    flex: 1,
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  statLabel: { color: C.muted, fontSize: 12, fontWeight: '600' },
  statSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  statValue: { fontSize: 26, fontWeight: '800', marginTop: 4 },
  dayCard: {
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.border,
  },
  dayToday: { borderColor: C.accent },
  dayName: { color: C.text, fontSize: 16, fontWeight: '700' },
  todayTag: {
    color: C.accent,
    fontSize: 10,
    fontWeight: '800',
    marginLeft: 8,
    letterSpacing: 1,
  },
  plannedText: { color: C.blue, fontSize: 14, marginTop: 3 },
  doneText: { color: C.green, fontSize: 14, marginTop: 3 },
  donePill: { backgroundColor: 'rgba(52,211,153,0.15)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20 },
  donePillText: { color: C.green, fontWeight: '700', fontSize: 13 },
  ghostBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  ghostBtnText: { color: C.muted, fontWeight: '700', fontSize: 14 },
  primaryBtn: { backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, marginLeft: 4 },
  primaryBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  resetBtn: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  resetText: { color: C.text, fontWeight: '600' },
  runRow: {
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.border,
  },
  runTop: { flexDirection: 'row', justifyContent: 'space-between' },
  runActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  runTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 20, alignItems: 'center' },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: C.card,
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: C.border,
  },
  modalTitle: { color: C.text, fontSize: 20, fontWeight: '800', marginBottom: 14 },
  label: { color: C.muted, fontSize: 13, fontWeight: '600', marginBottom: 6, marginTop: 8 },
  input: {
    backgroundColor: C.cardAlt,
    color: C.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
  },
  inputError: { borderColor: '#F87171' },
  preview: { color: C.green, fontWeight: '700', marginTop: 12 },
  error: { color: '#F87171', fontSize: 13, marginTop: 8 },
  modalActions: { flexDirection: 'row', alignItems: 'center', marginTop: 20 },
});
