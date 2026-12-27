import React, { useEffect, useMemo, useState } from 'react';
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
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'run-planner-v1';
const GITHUB_URL = 'https://github.com/Ayushmaan286/My_Runner';
const WORKOUT_TYPES = ['PUSH + RUN', 'PULL + RUN', 'RUN'];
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
  DAYS.map(() => ({ planned: null, type: null, done: false, distance: null, minutes: null, runId: null }));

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

  // Load saved data
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const data = JSON.parse(raw);
          if (data.plan) setPlan(data.plan);
          if (data.history) setHistory(data.history);
        }
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  // Save on change
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ plan, history })).catch(() => {});
  }, [plan, history, loaded]);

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

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={s.container}>
        <View style={s.wrap}>
          <View style={s.header}>
            <View>
              <Text style={s.title}>Run Planner</Text>
              <Text style={s.subtitle}>Plan your week. </Text>
            </View>
            <TouchableOpacity
              style={s.githubBtn}
              onPress={() => Linking.openURL(GITHUB_URL)}
              accessibilityRole="link"
              accessibilityLabel="Open the GitHub repository"
            >
              <Ionicons name="logo-github" size={26} color={C.text} />
            </TouchableOpacity>
          </View>

          {/* Week summary */}
          <View style={s.card}>
            <View style={s.rowBetween}>
              <Text style={s.cardLabel}>THIS WEEK</Text>
              <Text style={s.muted}>
                {doneCount}/{plannedCount} runs
              </Text>
            </View>
            <Text style={s.big}>
              {doneKm.toFixed(1)}
              <Text style={s.bigUnit}> / {plannedKm.toFixed(1)} km</Text>
            </Text>
            <View style={s.barBg}>
              <View style={[s.barFill, { width: `${progress * 100}%` }]} />
            </View>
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

          {/* Weekly plan */}
          <Text style={s.section}>Weekly plan</Text>
          {DAYS.map((name, i) => {
            const d = plan[i];
            const isToday = i === todayIndex();
            return (
              <View key={name} style={[s.dayCard, isToday && s.dayToday]}>
                <View style={s.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <View style={s.row}>
                      <Text style={s.dayName}>{name}</Text>
                      {d.planned != null && <Text style={s.typeTag}>{d.type || 'RUN'}</Text>}
                      {isToday && <Text style={s.todayTag}>TODAY</Text>}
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
                  </View>

                  {d.done ? (
                    <View style={s.donePill}>
                      <Text style={s.donePillText}>Done</Text>
                    </View>
                  ) : (
                    <View style={s.row}>
                      <TouchableOpacity style={s.ghostBtn} onPress={() => openPlan(i)}>
                        <Text style={s.ghostBtnText}>{d.planned != null ? 'Edit' : 'Plan'}</Text>
                      </TouchableOpacity>
                      {d.planned != null && (
                        <TouchableOpacity style={s.primaryBtn} onPress={() => openLog(i)}>
                          <Text style={s.primaryBtnText}>Log run</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              </View>
            );
          })}

          <TouchableOpacity style={s.resetBtn} onPress={newWeek}>
            <Text style={s.resetText}>Start a new week</Text>
          </TouchableOpacity>
          <Text style={s.hint}>Starting a new week clears the plan but keeps your run history and stats.</Text>

          {/* Completed runs */}
          <Text style={s.section}>Completed runs</Text>
          {history.length === 0 ? (
            <View style={s.card}>
              <Text style={s.muted}>No runs yet. Plan a day and tap “Log run” after you finish.</Text>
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
        </View>
      </ScrollView>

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
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function StatBox({ label, value, color }) {
  return (
    <View style={s.statBox}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={[s.statValue, { color }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  container: { paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center' },
  wrap: { width: '100%', maxWidth: 560 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  githubBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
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
