import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

// Android emulator uses 10.0.2.2; iOS simulator / Web uses localhost.
// Replace with your LAN IP (e.g., http://192.168.1.10:3000) when testing on a physical device.
const DEFAULT_API_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';

interface CallState {
  call_id: string;
  listener_id: string;
  listener_name: string;
  status: 'active' | 'ended';
  elapsed_seconds: number;
  minutes_billed: number;
  remaining_balance: number;
  end_reason: string | null;
}

function PulsingAudioVisualizer() {
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const barAnims = useRef([
    new Animated.Value(0.35),
    new Animated.Value(0.8),
    new Animated.Value(0.5),
    new Animated.Value(0.95),
    new Animated.Value(0.45),
  ]).current;

  useEffect(() => {
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 1400,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );

    const barLoops = barAnims.map((anim, idx) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(anim, {
            toValue: idx % 2 === 0 ? 1 : 0.25,
            duration: 320 + idx * 75,
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: idx % 2 === 0 ? 0.3 : 0.9,
            duration: 340 + idx * 65,
            useNativeDriver: true,
          }),
        ])
      )
    );

    pulseLoop.start();
    barLoops.forEach((loop) => loop.start());

    return () => {
      pulseLoop.stop();
      barLoops.forEach((loop) => loop.stop());
    };
  }, [pulseAnim, barAnims]);

  const haloScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.32],
  });
  const haloOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.45, 0],
  });

  return (
    <View style={styles.visualizerWrap}>
      <View style={styles.avatarContainer}>
        <Animated.View
          style={[
            styles.avatarHalo,
            { transform: [{ scale: haloScale }], opacity: haloOpacity },
          ]}
        />
        <View style={styles.avatarCircle}>
          <Text style={styles.avatarInitial}>A</Text>
        </View>
      </View>

      <View style={styles.waveformRow}>
        {barAnims.map((anim, index) => (
          <Animated.View
            key={index}
            style={[
              styles.waveBar,
              {
                transform: [{ scaleY: anim }],
              },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [showServerConfig, setShowServerConfig] = useState(false);

  const [phone, setPhone] = useState('+910000000001');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);

  const [token, setToken] = useState<string | null>(null);
  const [balance, setBalance] = useState<number>(0);
  const [listener, setListener] = useState<{ id: string; name: string }>({
    id: 'listener-1',
    name: 'Asha',
  });

  const [activeCall, setActiveCall] = useState<CallState | null>(null);
  const [lastCallSummary, setLastCallSummary] = useState<CallState | null>(null);
  const [loading, setLoading] = useState(false);
  const [topupAmountLoading, setTopupAmountLoading] = useState<number | null>(null);
  const [startingCall, setStartingCall] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Ref lock prevents double-tap race conditions before React state re-renders
  const startCallLock = useRef(false);

  async function apiFetch(path: string, options: RequestInit = {}) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(`${apiUrl}${path}`, { ...options, headers });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  async function handleRequestOtp() {
    setErrorMsg(null);
    setLoading(true);
    try {
      const data = await apiFetch('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setOtpRequested(true);
      setDevOtpHint(data.dev_otp || null);
      if (data.dev_otp) setOtpCode(data.dev_otp);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp() {
    setErrorMsg(null);
    setLoading(true);
    try {
      const data = await apiFetch('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone, code: otpCode }),
      });
      setToken(data.token);
      setBalance(data.user.balance);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setLoading(false);
    }
  }

  function handleLogout() {
    setToken(null);
    setOtpRequested(false);
    setOtpCode('');
    setDevOtpHint(null);
    setActiveCall(null);
    setLastCallSummary(null);
    setErrorMsg(null);
  }

  async function refreshWallet(authToken = token) {
    if (!authToken) return;
    try {
      const res = await fetch(`${apiUrl}/wallet`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        setBalance(data.balance);
        if (data.listeners?.length > 0) {
          setListener(data.listeners[0]);
        }
      }
    } catch {
      // Ignore transient refresh errors
    }
  }

  useEffect(() => {
    if (token) {
      refreshWallet(token);
    }
  }, [token]);

  async function handleTopUp(amount: number) {
    setErrorMsg(null);
    setTopupAmountLoading(amount);
    try {
      const data = await apiFetch('/wallet/topups', {
        method: 'POST',
        body: JSON.stringify({ amount }),
      });
      setBalance(data.balance);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setTopupAmountLoading(null);
    }
  }

  async function handleStartCall() {
    if (startCallLock.current || startingCall || activeCall?.status === 'active') return;
    startCallLock.current = true;
    setStartingCall(true);
    setErrorMsg(null);
    setLastCallSummary(null);

    try {
      const snapshot: CallState = await apiFetch('/calls', {
        method: 'POST',
        body: JSON.stringify({ listener_id: listener.id }),
      });
      setBalance(snapshot.remaining_balance);
      setActiveCall(snapshot);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setStartingCall(false);
      startCallLock.current = false;
    }
  }

  async function handleFastForward(seconds: number) {
    if (!activeCall) return;
    setErrorMsg(null);
    try {
      const data = await apiFetch('/dev/advance-time', {
        method: 'POST',
        body: JSON.stringify({ seconds }),
      });
      if (data.call) {
        const snapshot: CallState = data.call;
        setBalance(snapshot.remaining_balance);
        if (snapshot.status === 'ended') {
          setActiveCall(null);
          setLastCallSummary(snapshot);
        } else {
          setActiveCall(snapshot);
        }
      }
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  }

  // Heartbeat loop (~every 15 seconds) + 1s local visual ticker synced to server authoritative values
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'active' || !token) return;

    const sendHeartbeat = async () => {
      try {
        const snapshot: CallState = await apiFetch(`/calls/${activeCall.call_id}/heartbeat`, {
          method: 'POST',
        });
        setBalance(snapshot.remaining_balance);
        if (snapshot.status === 'ended') {
          setActiveCall(null);
          setLastCallSummary(snapshot);
        } else {
          setActiveCall(snapshot);
        }
      } catch (e: any) {
        setErrorMsg(e.message);
      }
    };

    const hbTimer = setInterval(sendHeartbeat, 15_000);
    const uiTick = setInterval(() => {
      setActiveCall((prev) =>
        prev && prev.status === 'active'
          ? { ...prev, elapsed_seconds: prev.elapsed_seconds + 1 }
          : prev
      );
    }, 1_000);

    return () => {
      clearInterval(hbTimer);
      clearInterval(uiTick);
    };
  }, [activeCall?.call_id, activeCall?.status, token]);

  async function handleEndCall() {
    if (!activeCall) return;
    setLoading(true);
    try {
      const snapshot: CallState = await apiFetch(`/calls/${activeCall.call_id}/end`, {
        method: 'POST',
      });
      setBalance(snapshot.remaining_balance);
      setActiveCall(null);
      setLastCallSummary(snapshot);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setLoading(false);
    }
  }

  function formatDuration(totalSec: number) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // SCREEN 1: OTP LOGIN
  if (!token) {
    return (
      <SafeAreaView style={styles.screenBg}>
        <StatusBar barStyle="dark-content" />
        <ScrollView contentContainerStyle={styles.scrollCenter} keyboardShouldPersistTaps="handled">
          <View style={styles.shell}>
            <View style={styles.brandHeader}>
              <View style={styles.logoMark}>
                <Text style={styles.logoMarkText}>P</Text>
              </View>
              <Text style={styles.brandTitle}>Pulse</Text>
              <Text style={styles.brandTagline}>
                Instant 1-on-1 Audio Conversations • ₹1 / started min
              </Text>
            </View>

            <View style={styles.lightCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardHeading}>Sign in with Mobile</Text>
                <TouchableOpacity onPress={() => setShowServerConfig((v) => !v)}>
                  <Text style={styles.linkText}>
                    {showServerConfig ? 'Hide API' : 'API URL'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showServerConfig && (
                <View style={styles.serverBox}>
                  <Text style={styles.inputLabel}>Backend Endpoint</Text>
                  <TextInput
                    style={styles.input}
                    value={apiUrl}
                    onChangeText={setApiUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>
              )}

              <Text style={styles.inputLabel}>Phone Number</Text>
              <TextInput
                style={[styles.input, otpRequested && styles.inputLocked]}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                editable={!otpRequested}
                placeholder="+910000000001"
              />

              {!otpRequested ? (
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleRequestOtp}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Send Verification OTP</Text>
                  )}
                </TouchableOpacity>
              ) : (
                <>
                  {devOtpHint && (
                    <View style={styles.otpBanner}>
                      <Text style={styles.otpBannerText}>
                        Mock SMS Code: <Text style={styles.otpCodeHighlight}>{devOtpHint}</Text>
                      </Text>
                    </View>
                  )}

                  <View style={styles.rowBetween}>
                    <Text style={styles.inputLabel}>4-Digit OTP</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setOtpRequested(false);
                        setOtpCode('');
                        setErrorMsg(null);
                      }}
                    >
                      <Text style={styles.linkText}>Change Number</Text>
                    </TouchableOpacity>
                  </View>

                  <TextInput
                    style={[styles.input, styles.otpInput]}
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    maxLength={6}
                    placeholder="1234"
                  />

                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={handleVerifyOtp}
                    disabled={loading}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Verify & Enter Wallet</Text>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {errorMsg && (
                <View style={styles.errorBanner}>
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              )}
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // SCREEN 2: ACTIVE IN-CALL SCREEN (DARK COCKPIT)
  if (activeCall && activeCall.status === 'active') {
    const isLowBalance = activeCall.remaining_balance <= 1;

    return (
      <SafeAreaView style={styles.darkScreenBg}>
        <StatusBar barStyle="light-content" />
        <ScrollView contentContainerStyle={styles.scrollCenter}>
          <View style={styles.shell}>
            <View style={styles.darkCallCard}>
              <View style={styles.livePill}>
                <View style={styles.liveDot} />
                <Text style={styles.livePillText}>LIVE • MOCK AUDIO CONNECTED</Text>
              </View>

              <PulsingAudioVisualizer />

              <Text style={styles.callListenerName}>{activeCall.listener_name}</Text>
              <Text style={styles.callRateSub}>₹1 per started minute • Server-billed</Text>

              <Text style={styles.callTimer}>{formatDuration(activeCall.elapsed_seconds)}</Text>

              {isLowBalance && (
                <View style={styles.lowBalanceBanner}>
                  <Text style={styles.lowBalanceText}>
                    {activeCall.remaining_balance === 0
                      ? '₹0 remaining — call will auto-end on next started minute'
                      : 'Low balance (₹1 left) — auto-ends cleanly at ₹0'}
                  </Text>
                </View>
              )}

              <View style={styles.darkStatsGrid}>
                <View style={styles.darkStatTile}>
                  <Text style={styles.darkStatLabel}>SERVER BALANCE</Text>
                  <Text
                    style={[
                      styles.darkStatValue,
                      isLowBalance && { color: '#FBBF24' },
                    ]}
                  >
                    ₹{activeCall.remaining_balance}
                  </Text>
                </View>
                <View style={styles.darkStatTile}>
                  <Text style={styles.darkStatLabel}>MINUTES BILLED</Text>
                  <Text style={styles.darkStatValue}>{activeCall.minutes_billed} min</Text>
                </View>
              </View>

              <Text style={styles.syncCaption}>Heartbeat syncs every 15s with server</Text>

              {__DEV__ && (
                <View style={styles.devCard}>
                  <Text style={styles.devTitle}>DEV CLOCK FAST-FORWARD</Text>
                  <View style={styles.devBtnRow}>
                    <TouchableOpacity
                      style={styles.devBtn}
                      onPress={() => handleFastForward(30)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.devBtnText}>+30s</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.devBtn}
                      onPress={() => handleFastForward(61)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.devBtnText}>+61s</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <TouchableOpacity
                style={styles.endCallBtn}
                onPress={handleEndCall}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.endCallBtnText}>End Call</Text>
                )}
              </TouchableOpacity>
            </View>

            {errorMsg && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // SCREEN 3: WALLET & CALL LAUNCHER
  return (
    <SafeAreaView style={styles.screenBg}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.scrollCenter}>
        <View style={styles.shell}>
          {/* Top Bar */}
          <View style={styles.topHeader}>
            <View>
              <Text style={styles.headerTitle}>Pulse</Text>
              <Text style={styles.headerSub}>{phone}</Text>
            </View>
            <TouchableOpacity style={styles.signOutChip} onPress={handleLogout}>
              <Text style={styles.signOutText}>Sign Out</Text>
            </TouchableOpacity>
          </View>

          {/* Dark Hero Wallet Card */}
          <View style={styles.walletHeroCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.walletEyebrow}>WALLET BALANCE</Text>
              <View style={styles.currencyBadge}>
                <Text style={styles.currencyBadgeText}>INR • PREPAID</Text>
              </View>
            </View>

            <Text style={styles.walletAmount}>₹{balance}</Text>
            <Text style={styles.walletHint}>
              {balance >= 1
                ? `Ready for up to ${balance} started minute${balance === 1 ? '' : 's'}`
                : 'Add credits below to start a call'}
            </Text>

            <View style={styles.topupGrid}>
              {[2, 5, 10].map((amt) => {
                const isThisLoading = topupAmountLoading === amt;
                return (
                  <TouchableOpacity
                    key={amt}
                    style={styles.topupPill}
                    onPress={() => handleTopUp(amt)}
                    disabled={topupAmountLoading !== null}
                    activeOpacity={0.8}
                  >
                    {isThisLoading ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.topupPillText}>+ ₹{amt}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Listener Card */}
          <View style={styles.lightCard}>
            <View style={styles.listenerHeader}>
              <View style={styles.listenerAvatar}>
                <Text style={styles.listenerAvatarText}>
                  {listener.name.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.listenerInfo}>
                <View style={styles.onlineRow}>
                  <View style={styles.onlineDot} />
                  <Text style={styles.onlineLabel}>ONLINE • AUTO-ACCEPT</Text>
                </View>
                <Text style={styles.listenerTitle}>{listener.name}</Text>
                <Text style={styles.listenerMeta}>₹1 / started min • ₹1 debited on connect</Text>
              </View>
            </View>

            <TouchableOpacity
              style={[
                styles.callPrimaryBtn,
                (startingCall || balance < 1) && styles.callDisabledBtn,
              ]}
              onPress={handleStartCall}
              disabled={startingCall || balance < 1}
              activeOpacity={0.85}
            >
              {startingCall ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {balance < 1 ? 'Top Up Wallet to Call' : `Start Call with ${listener.name}`}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Last Call Receipt Card */}
          {lastCallSummary && (
            <View style={styles.receiptCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.receiptTitle}>Last Call Summary</Text>
                <View
                  style={[
                    styles.reasonBadge,
                    lastCallSummary.end_reason === 'zero_balance'
                      ? styles.reasonBadgeWarn
                      : styles.reasonBadgeNeutral,
                  ]}
                >
                  <Text
                    style={[
                      styles.reasonBadgeText,
                      lastCallSummary.end_reason === 'zero_balance'
                        ? styles.reasonBadgeTextWarn
                        : styles.reasonBadgeTextNeutral,
                    ]}
                  >
                    {lastCallSummary.end_reason === 'zero_balance'
                      ? 'Auto-ended (₹0 Balance)'
                      : 'Caller Hung Up'}
                  </Text>
                </View>
              </View>

              <View style={styles.receiptMetrics}>
                <View style={styles.receiptCol}>
                  <Text style={styles.receiptLabel}>Duration</Text>
                  <Text style={styles.receiptVal}>
                    {formatDuration(lastCallSummary.elapsed_seconds)}
                  </Text>
                </View>
                <View style={styles.receiptCol}>
                  <Text style={styles.receiptLabel}>Total Billed</Text>
                  <Text style={styles.receiptVal}>₹{lastCallSummary.minutes_billed}</Text>
                </View>
                <View style={styles.receiptCol}>
                  <Text style={styles.receiptLabel}>Remaining</Text>
                  <Text style={styles.receiptVal}>₹{lastCallSummary.remaining_balance}</Text>
                </View>
              </View>
            </View>
          )}

          {errorMsg && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screenBg: {
    flex: 1,
    backgroundColor: '#F1F5F9',
  },
  darkScreenBg: {
    flex: 1,
    backgroundColor: '#090D16',
  },
  scrollCenter: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  shell: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  // Brand & Login
  brandHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoMark: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#4F46E5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  logoMarkText: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '800',
  },
  brandTitle: {
    fontSize: 30,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.5,
  },
  brandTagline: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  lightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 14,
    elevation: 2,
  },
  cardHeading: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4F46E5',
  },
  serverBox: {
    marginTop: 8,
    marginBottom: 4,
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '500',
  },
  inputLocked: {
    backgroundColor: '#E2E8F0',
    color: '#475569',
  },
  otpInput: {
    letterSpacing: 6,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  otpBanner: {
    marginTop: 14,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  otpBannerText: {
    fontSize: 13,
    color: '#3730A3',
    textAlign: 'center',
  },
  otpCodeHighlight: {
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  primaryBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 16,
  },

  // Wallet Screen
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.4,
  },
  headerSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  signOutChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  signOutText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  walletHeroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 22,
    padding: 22,
    marginBottom: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 4,
  },
  walletEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 1,
  },
  currencyBadge: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  currencyBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#38BDF8',
    letterSpacing: 0.6,
  },
  walletAmount: {
    fontSize: 44,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 10,
    fontVariant: ['tabular-nums'],
  },
  walletHint: {
    fontSize: 13,
    color: '#94A3B8',
    marginTop: 2,
    marginBottom: 18,
  },
  topupGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  topupPill: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  topupPillText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },

  // Listener Card
  listenerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  listenerAvatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#EEF2FF',
    borderWidth: 2,
    borderColor: '#C7D2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listenerAvatarText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#4F46E5',
  },
  listenerInfo: {
    flex: 1,
  },
  onlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  onlineLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
    letterSpacing: 0.5,
  },
  listenerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
  },
  listenerMeta: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  callPrimaryBtn: {
    backgroundColor: '#10B981',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  callDisabledBtn: {
    backgroundColor: '#94A3B8',
  },

  // Receipt Card
  receiptCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  receiptTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  reasonBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  reasonBadgeWarn: {
    backgroundColor: '#FEF3C7',
  },
  reasonBadgeNeutral: {
    backgroundColor: '#F1F5F9',
  },
  reasonBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  reasonBadgeTextWarn: {
    color: '#B45309',
  },
  reasonBadgeTextNeutral: {
    color: '#475569',
  },
  receiptMetrics: {
    flexDirection: 'row',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  receiptCol: {
    flex: 1,
  },
  receiptLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  receiptVal: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },

  // Active Call Dark Cockpit
  darkCallCard: {
    backgroundColor: '#111827',
    borderRadius: 26,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1F2937',
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 20,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  livePillText: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  visualizerWrap: {
    alignItems: 'center',
    marginBottom: 14,
  },
  avatarContainer: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarHalo: {
    position: 'absolute',
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#4F46E5',
  },
  avatarCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: '#4F46E5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#818CF8',
  },
  avatarInitial: {
    fontSize: 32,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  waveformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 22,
    marginTop: 12,
  },
  waveBar: {
    width: 4,
    height: 20,
    borderRadius: 2,
    backgroundColor: '#34D399',
  },
  callListenerName: {
    fontSize: 24,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  callRateSub: {
    fontSize: 13,
    color: '#94A3B8',
    marginTop: 3,
  },
  callTimer: {
    fontSize: 48,
    fontWeight: '800',
    color: '#FFFFFF',
    marginVertical: 16,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  lowBalanceBanner: {
    width: '100%',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 14,
  },
  lowBalanceText: {
    color: '#FBBF24',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  darkStatsGrid: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  darkStatTile: {
    flex: 1,
    backgroundColor: '#1F2937',
    padding: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  darkStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9CA3AF',
    letterSpacing: 0.7,
  },
  darkStatValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F9FAFB',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  syncCaption: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 12,
  },
  devCard: {
    width: '100%',
    marginTop: 16,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(250, 204, 21, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.3)',
  },
  devTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FDE047',
    letterSpacing: 0.8,
    marginBottom: 8,
    textAlign: 'center',
  },
  devBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  devBtn: {
    flex: 1,
    backgroundColor: '#1F2937',
    borderWidth: 1,
    borderColor: '#374151',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  devBtnText: {
    color: '#FDE047',
    fontWeight: '700',
    fontSize: 14,
  },
  endCallBtn: {
    width: '100%',
    backgroundColor: '#EF4444',
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
    marginTop: 20,
  },
  endCallBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 16,
  },

  // Errors
  errorBanner: {
    marginTop: 12,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
});