import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {HeaderBackButton} from '@react-navigation/elements';
import {BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useVault} from '../auth/VaultContext';
import {executeRequest, failureMessage} from '../browser/requests';
import AccountAvatar from '../components/AccountAvatar';
import ConfirmSheet from '../components/ConfirmSheet';
import PinPad from '../components/PinPad';
import {APP_VERSION} from '../config';
import {AutoChoice, ranToday, readAutoTasks, writeAutoTask} from '../storage/autoTasks';
import {readAutoLock, writeAutoLock} from '../storage/security';
import {biometricEnabled} from '../storage/vault';
import {addCustomRpc, customRpcs, measureRpc, rpcChoices, savedRpc, selectRpc} from '../steem/rpc';
import {Palette, useColors, useTheme, useThemedStyles} from '../theme';

const LOCK_CHOICES = [
  {label: 'Now', value: 0},
  {label: '1 min', value: 60},
  {label: '5 min', value: 300},
  {label: 'Never', value: -1},
];

type Page = 'security' | 'node' | 'tasks' | 'erase';

const PAGES: {id: Page; label: string; note: string; danger?: boolean}[] = [
  {id: 'security', label: 'Theme and security', note: 'Look, lock, fingerprint, and PIN.'},
  {id: 'node', label: 'RPC node', note: 'The Steem node this phone uses.'},
  {id: 'tasks', label: 'Automated task', note: 'Claim rewards and account tokens.'},
  {id: 'erase', label: 'Erase data', note: 'Remove the PIN, keys, and settings.', danger: true},
];

export default function SettingsScreen() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation();
  const [page, setPage] = useState<Page | null>(null);
  const current = PAGES.find(item => item.id === page);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: current?.label || 'Settings',
      headerLeft: () => (
        <HeaderBackButton
          tintColor={colors.text}
          onPress={() => (page ? setPage(null) : navigation.goBack())}
        />
      ),
    });
  }, [navigation, page, colors.text, current?.label]);

  useEffect(() => {
    if (!page) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPage(null);
      return true;
    });
    return () => sub.remove();
  }, [page]);

  if (page === 'security') return <SecurityPage />;
  if (page === 'node') return <NodePage />;
  if (page === 'tasks') return <TasksPage />;
  if (page === 'erase') return <ErasePage />;

  return (
    <View style={styles.menuScreen}>
      <View style={styles.card}>
        {PAGES.map((item, index) => (
          <Pressable key={item.id} style={[styles.menuLine, index > 0 && styles.lineTop]} onPress={() => setPage(item.id)}>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, item.danger && {color: colors.danger}]}>{item.label}</Text>
              <Text style={styles.menuNote}>{item.note}</Text>
            </View>
            <Text style={[styles.caret, {color: colors.muted}]}>›</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function SecurityPage() {
  const colors = useColors();
  const {mode, setMode} = useTheme();
  const styles = useThemedStyles(makeStyles);
  const {setBiometric, checkPin, changePin} = useVault();
  const [autoLock, setAutoLock] = useState(60);
  const [biometric, setBiometricOn] = useState(false);
  const [error, setError] = useState('');
  const [pinStep, setPinStep] = useState<null | 'old' | 'next' | 'confirm'>(null);
  const [oldPin, setOldPin] = useState('');
  const [nextPin, setNextPin] = useState('');
  const [draft, setDraft] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinNote, setPinNote] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    readAutoLock().then(setAutoLock).catch(() => undefined);
    biometricEnabled().then(setBiometricOn).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (draft.length < 4 || !pinStep || saving.current) return;
    if (pinStep === 'old') {
      saving.current = true;
      checkPin(draft).then(() => {
        setOldPin(draft);
        setDraft('');
        setPinError('');
        setPinStep('next');
      }).catch(cause => {
        setPinError(cause instanceof Error ? cause.message : 'Wrong PIN.');
        setDraft('');
      }).finally(() => {
        saving.current = false;
      });
      return;
    }
    if (pinStep === 'next') {
      setNextPin(draft);
      setDraft('');
      setPinStep('confirm');
      return;
    }
    if (draft !== nextPin) {
      setPinError('Those PINs do not match.');
      setDraft('');
      setNextPin('');
      setPinStep('next');
      return;
    }
    saving.current = true;
    changePin(oldPin, draft).then(() => {
      setPinStep(null);
      setDraft('');
      setOldPin('');
      setNextPin('');
      setPinError('');
      setPinNote('PIN updated.');
    }).catch(cause => {
      setPinError(cause instanceof Error ? cause.message : 'Could not change the PIN.');
      setDraft('');
      setNextPin('');
      setPinStep('next');
    }).finally(() => {
      saving.current = false;
    });
  }, [draft, pinStep, nextPin, oldPin, checkPin, changePin]);

  if (pinStep) {
    const prompt = pinStep === 'old'
      ? 'Enter your current PIN'
      : pinStep === 'next'
        ? 'Choose a new 4-digit PIN'
        : 'Enter the new PIN again';
    return (
      <View style={styles.pinScreen}>
        <View style={styles.pinBody}>
          <Text style={styles.pinPrompt}>{prompt}</Text>
          <PinPad value={draft} onChange={setDraft} />
          {pinError ? <Text style={styles.formError}>{pinError}</Text> : null}
        </View>
        <Pressable style={styles.pinCancel} onPress={() => { setPinStep(null); setDraft(''); setPinError(''); }}>
          <Text style={styles.link}>Cancel</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.label}>Theme</Text>
        <View style={styles.segment}>
          {(['dark', 'light'] as const).map(choice => {
            const on = mode === choice;
            return (
              <Pressable key={choice} style={[styles.choice, on && styles.choiceOn]} onPress={() => setMode(choice)}>
                <Text style={[styles.choiceText, on && {color: colors.accentDeep}]}>{choice === 'dark' ? 'Dark' : 'Light'}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.label}>Lock after</Text>
        <View style={styles.segment}>
          {LOCK_CHOICES.map(choice => {
            const on = autoLock === choice.value;
            return (
              <Pressable
                key={choice.label}
                style={[styles.choice, on && styles.choiceOn]}
                onPress={() => { setAutoLock(choice.value); writeAutoLock(choice.value).catch(() => undefined); }}>
                <Text style={[styles.choiceText, on && {color: colors.accentDeep}]}>{choice.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.hairline} />
        <Pressable
          style={styles.line}
          accessibilityRole="switch"
          accessibilityState={{checked: biometric}}
          onPress={async () => {
            setError('');
            try {
              await setBiometric(!biometric);
              setBiometricOn(!biometric);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Could not change fingerprint unlock.');
            }
          }}>
          <Text style={styles.lineTitle}>Fingerprint</Text>
          <View style={[styles.track, biometric && styles.trackOn]}>
            <View style={[styles.knob, biometric && styles.knobOn]} />
          </View>
        </Pressable>
        <View style={styles.hairline} />
        <Pressable style={styles.line} onPress={() => { setPinNote(''); setPinError(''); setPinStep('old'); }}>
          <Text style={styles.lineTitle}>Change PIN</Text>
          <Text style={[styles.caret, {color: colors.muted}]}>›</Text>
        </Pressable>
      </View>
      {pinNote ? <Text style={styles.pinNote}>{pinNote}</Text> : null}
      {error ? <Text style={styles.formError}>{error}</Text> : null}
    </ScrollView>
  );
}

function NodePage() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [nodes, setNodes] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const [latency, setLatency] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState('');
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([savedRpc(), customRpcs()]).then(([current, extra]) => {
      setSelected(current);
      setNodes(rpcChoices(extra));
    }).catch(() => undefined);
  }, []);

  const testNodes = async () => {
    setError('');
    setTesting(true);
    const results: Record<string, string> = {};
    try {
      for (const node of nodes) {
        try {
          results[node] = `${await measureRpc(node)} ms`;
        } catch {
          results[node] = 'Down';
        }
        setLatency({...results});
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTight}>Node</Text>
        <Pressable onPress={testNodes} disabled={testing} hitSlop={8}>
          <Text style={[styles.link, testing && styles.disabled]}>{testing ? 'Checking' : 'Speed'}</Text>
        </Pressable>
      </View>
      <View style={styles.card}>
        {nodes.map((node, index) => {
          const on = node === selected;
          const speed = latency[node];
          return (
            <Pressable
              key={node}
              style={[styles.line, index > 0 && styles.lineTop]}
              onPress={() => selectRpc(node).then(() => setSelected(node)).catch(cause => setError(cause instanceof Error ? cause.message : 'Could not switch node.'))}>
              <Text style={[styles.lineTitle, on && {color: colors.accentDeep}]} numberOfLines={1}>{node.replace(/^https?:\/\//, '')}</Text>
              {speed ? <Text style={[styles.speed, speed === 'Down' && styles.speedDown]}>{speed}</Text> : on ? <Text style={styles.using}>Using</Text> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.addBox}>
        <TextInput
          style={styles.addInput}
          value={custom}
          onChangeText={setCustom}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://api.example"
          placeholderTextColor={colors.muted}
          keyboardType="url"
          autoComplete="off"
        />
        <Pressable
          style={styles.add}
          disabled={adding}
          onPress={async () => {
            setError('');
            setAdding(true);
            try {
              const next = await addCustomRpc(custom);
              const extra = await customRpcs();
              setNodes(rpcChoices(extra));
              setSelected(next);
              setCustom('');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Could not add that node.');
            } finally {
              setAdding(false);
            }
          }}>
          <Text style={[styles.link, adding && styles.disabled]}>{adding ? 'Checking' : 'Add'}</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.formError}>{error}</Text> : null}
    </ScrollView>
  );
}

function TasksPage() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const {accounts, activeName} = useVault();
  const [choices, setChoices] = useState<Record<string, AutoChoice>>({});
  const [name, setName] = useState(activeName || accounts[0]?.name || '');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    readAutoTasks().then(setChoices).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (name && accounts.some(account => account.name === name)) return;
    setName(activeName || accounts[0]?.name || '');
  }, [accounts, activeName, name]);

  const account = accounts.find(item => item.name === name);
  const choice = account ? choices[account.name] || {reward: false, claimAccount: false} : null;

  const toggle = (key: keyof AutoChoice) => {
    if (!account || !choice) return;
    const next = {...choice, [key]: !choice[key]};
    setChoices(existing => ({...existing, [account.name]: next}));
    writeAutoTask(account.name, next).catch(() => undefined);
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {accounts.length === 0 ? <Text style={styles.hint}>Add an account on the wallet first.</Text> : null}
      {account ? (
        <View style={styles.accountWrap}>
          <Pressable
            style={styles.accountBar}
            onPress={() => { if (accounts.length > 1) setOpen(value => !value); }}
            accessibilityLabel="Choose account">
            <AccountAvatar name={account.name} size={32} />
            <Text style={styles.accountName} numberOfLines={1}>{account.name}</Text>
            {accounts.length > 1 ? <Text style={[styles.accountCaret, {color: colors.accent}]}>{open ? '▴' : '▾'}</Text> : null}
          </Pressable>
          {open ? (
            <View style={styles.accountMenu}>
              {accounts.map(item => {
                const current = item.name === account.name;
                return (
                  <Pressable
                    key={item.name}
                    style={[styles.accountRow, current && styles.accountRowOn]}
                    onPress={() => { setName(item.name); setOpen(false); }}>
                    <AccountAvatar name={item.name} size={32} />
                    <Text style={[styles.accountRowText, current && styles.accountRowTextOn]} numberOfLines={1}>{item.name}</Text>
                    <Text style={styles.accountMark}>{current ? '✓' : ''}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}
      {account && choice ? (
        <View style={styles.card}>
          <Text style={styles.label}>Operations</Text>
          <TaskRow
            title="Claim rewards"
            note={!account.keys.posting ? 'Needs a posting key.' : ranToday(choice.rewardDay) ? 'Already claimed today. It runs again tomorrow.' : 'Claims once a day, the next time you open the app.'}
            checked={choice.reward && Boolean(account.keys.posting)}
            disabled={!account.keys.posting}
            onPress={() => { if (account.keys.posting) toggle('reward'); }}
          />
          <View style={styles.hairline} />
          <TaskRow
            title="Claim accounts"
            note={!account.keys.active ? 'Needs an active key.' : ranToday(choice.claimDay) ? 'Already claimed today. It runs again tomorrow.' : 'Once a day, uses 70% of RC and claims as many account tokens as that pays for.'}
            checked={choice.claimAccount && Boolean(account.keys.active)}
            disabled={!account.keys.active}
            onPress={() => { if (account.keys.active) toggle('claimAccount'); }}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

function TaskRow({title, note, checked, disabled, onPress}: {title: string; note: string; checked: boolean; disabled?: boolean; onPress: () => void}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable style={[styles.taskRow, disabled && styles.disabled]} onPress={onPress} disabled={disabled}>
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <Text style={styles.tick}>✓</Text> : null}
      </View>
      <View style={styles.taskCopy}>
        <Text style={styles.taskTitle}>{title}</Text>
        <Text style={styles.taskNote}>{note}</Text>
      </View>
    </Pressable>
  );
}

function ErasePage() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const {wipe} = useVault();
  const [forgetKeys, setForgetKeys] = useState(false);
  const [forgetCopy, setForgetCopy] = useState(false);
  const [error, setError] = useState('');
  const readyToErase = forgetKeys && forgetCopy;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.hint}>Removes the PIN, keys, and settings from this phone.</Text>
        <Check label="I understand this cannot be undone." checked={forgetKeys} onPress={() => setForgetKeys(value => !value)} />
        <Check label="I still have my keys or master password." checked={forgetCopy} onPress={() => setForgetCopy(value => !value)} />
        <View style={styles.hairline} />
        <Pressable
          style={styles.clear}
          disabled={!readyToErase}
          onPress={() => wipe().catch(cause => setError(cause instanceof Error ? cause.message : 'Could not clear this phone.'))}>
          <Text style={[styles.eraseText, !readyToErase && styles.disabled]}>Clear all data</Text>
        </Pressable>
      </View>
      {error ? <Text style={[styles.formError, {color: colors.danger}]}>{error}</Text> : null}
    </ScrollView>
  );
}

export function AboutScreen() {
  const styles = useThemedStyles(makeStyles);
  const {accounts, activeName, importAccounts} = useVault();
  const [voteOpen, setVoteOpen] = useState(false);
  const [voteBusy, setVoteBusy] = useState(false);
  const [voteError, setVoteError] = useState('');
  const [voteNote, setVoteNote] = useState('');

  const askWitnessVote = () => {
    const account = accounts.find(item => item.name === activeName);
    if (!account?.keys.active) {
      setVoteError('This account has no active key, so it cannot vote for a witness.');
      return;
    }
    setVoteError('');
    setVoteOpen(true);
  };

  const sendWitnessVote = async () => {
    const account = accounts.find(item => item.name === activeName);
    if (!account) return;
    setVoteBusy(true);
    setVoteError('');
    try {
      await executeRequest({
        type: 'witnessVote',
        username: account.name,
        witness: 'bangla.witness',
        vote: true,
      }, account, importAccounts);
      setVoteOpen(false);
      setVoteNote('Your vote for @bangla.witness was broadcast.');
    } catch (cause) {
      setVoteError(failureMessage(cause));
    } finally {
      setVoteBusy(false);
    }
  };

  return (
    <View style={styles.screen}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.page}>
        <View style={styles.heroRow}>
          <Text style={[styles.heroTitle, styles.name]}>Steem Keychain</Text>
          <Text style={styles.version}>{APP_VERSION}</Text>
        </View>
        <Text style={styles.blockTitle}>What it does</Text>
        <Text style={styles.copy}>Balances, transfers, savings, governance, and dApp signing.</Text>
        <Text style={styles.blockTitle}>Keys</Text>
        <Text style={styles.copy}>Keys stay encrypted on this phone.</Text>
        <Text style={styles.blockTitle}>Built by</Text>
        <Text style={styles.copy}>The bangla.witness team.</Text>
        <Text style={styles.blockTitle}>Support the wallet</Text>
        <Text style={styles.copy}>To support this wallet, vote for the witness @bangla.witness.</Text>
        <Pressable style={styles.voteButton} onPress={askWitnessVote}>
          <Text style={styles.voteButtonText}>Vote for @bangla.witness</Text>
        </Pressable>
        {voteNote ? <Text style={styles.voteNote}>{voteNote}</Text> : null}
        {voteError && !voteOpen ? <Text style={styles.error}>{voteError}</Text> : null}
      </ScrollView>
      {voteOpen && activeName ? (
        <ConfirmSheet
          title="Vote witness"
          lines={[`Account @${activeName}`, 'Vote for @bangla.witness']}
          busy={voteBusy}
          error={voteError}
          onCancel={() => { if (!voteBusy) { setVoteOpen(false); setVoteError(''); } }}
          onConfirm={sendWitnessVote}
        />
      ) : null}
    </View>
  );
}

export function PrivacyScreen() {
  const styles = useThemedStyles(makeStyles);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.page}>
      <Text style={styles.heroTitle}>Your keys stay here</Text>
      <Text style={styles.copy}>Steem Keychain is a wallet on this phone. There is no Steem Keychain server, and nothing here receives your keys or PIN.</Text>
      <Text style={styles.blockTitle}>On this phone</Text>
      <Text style={styles.copy}>Keys are stored with AES-256. The PIN stays on this phone, and only the secure store sees it when fingerprint unlock is on.</Text>
      <Text style={styles.blockTitle}>What a node sees</Text>
      <Text style={styles.copy}>Nodes see account names and the operations you broadcast. Prices come from the Steem market and CoinGecko.</Text>
      <Text style={styles.blockTitle}>You confirm each step</Text>
      <Text style={styles.copy}>You confirm every transaction. A transfer on the chain cannot be undone.</Text>
    </ScrollView>
  );
}

function Check({label, checked, onPress}: {label: string; checked: boolean; onPress: () => void}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable style={styles.check} onPress={onPress}>
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <Text style={styles.tick}>✓</Text> : null}
      </View>
      <Text style={styles.checkLabel}>{label}</Text>
    </Pressable>
  );
}

function edge(c: Palette) {
  return c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47';
}

function lift(c: Palette) {
  return {
    shadowColor: c.text,
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: c.background === '#eef4f3' ? 0.05 : 0.16,
    shadowRadius: 2,
    elevation: 1,
  };
}

function makeStyles(c: Palette) {
  const line = edge(c);
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: c.background},
    menuScreen: {flex: 1, backgroundColor: c.background, paddingTop: 12},
    menuLine: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14},
    menuCopy: {flex: 1},
    menuTitle: {color: c.text, fontSize: 16, fontWeight: '700'},
    menuNote: {color: c.muted, fontSize: 13, lineHeight: 18, marginTop: 2},
    caret: {fontSize: 22, fontWeight: '400'},
    pinScreen: {flex: 1, backgroundColor: c.background, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 28},
    pinBody: {flex: 1, justifyContent: 'center'},
    pinCancel: {alignItems: 'center', paddingVertical: 12, marginBottom: 96},
    pinPrompt: {color: c.text, fontSize: 16, fontWeight: '700', textAlign: 'center', marginBottom: 8},
    pinNote: {color: c.accentDeep, fontSize: 13, fontWeight: '700', paddingHorizontal: 16, paddingTop: 12},
    accountWrap: {marginHorizontal: 16, marginTop: 12, marginBottom: 12},
    accountBar: {flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, paddingHorizontal: 12, paddingVertical: 10, ...lift(c)},
    accountName: {flex: 1, color: c.text, fontSize: 16, fontWeight: '800'},
    accountCaret: {fontSize: 14, fontWeight: '800', width: 18, textAlign: 'center'},
    accountMenu: {marginTop: 6, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, padding: 6, ...lift(c)},
    accountRow: {flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 8},
    accountRowOn: {backgroundColor: c.accentSoft},
    accountRowText: {flex: 1, color: c.text, fontSize: 15, fontWeight: '700'},
    accountRowTextOn: {color: c.accentDeep},
    accountMark: {color: c.accent, fontSize: 16, fontWeight: '800', width: 18, textAlign: 'center'},
    taskRow: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 12},
    taskCopy: {flex: 1},
    taskTitle: {color: c.text, fontSize: 15, fontWeight: '800'},
    taskNote: {color: c.muted, fontSize: 12, lineHeight: 16, marginTop: 2},
    content: {paddingBottom: 28},
    section: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 8},
    sectionTight: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase'},
    sectionHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 8},
    card: {marginHorizontal: 16, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, ...lift(c)},
    label: {color: c.muted, fontSize: 12, fontWeight: '700', paddingHorizontal: 12, paddingTop: 12, paddingBottom: 6},
    segment: {flexDirection: 'row', gap: 4, marginHorizontal: 8, marginBottom: 8, padding: 3, borderRadius: 8, backgroundColor: c.background},
    choice: {flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 6},
    choiceOn: {backgroundColor: c.card, ...lift(c)},
    choiceText: {color: c.muted, fontSize: 13, fontWeight: '700'},
    hairline: {height: StyleSheet.hairlineWidth, backgroundColor: line},
    line: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 12},
    lineTop: {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line},
    lineTitle: {flex: 1, color: c.text, fontSize: 15, fontWeight: '700'},
    lineValue: {color: c.muted, fontSize: 14, fontWeight: '800'},
    track: {width: 36, height: 20, borderRadius: 10, backgroundColor: c.line, padding: 2, justifyContent: 'center'},
    trackOn: {backgroundColor: c.accent},
    knob: {width: 16, height: 16, borderRadius: 8, backgroundColor: c.card},
    knobOn: {alignSelf: 'flex-end'},
    using: {color: c.accentDeep, fontSize: 12, fontWeight: '700'},
    link: {color: c.accentDeep, fontSize: 14, fontWeight: '800'},
    addBox: {flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginTop: 8, paddingLeft: 12, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, ...lift(c)},
    addInput: {flex: 1, color: c.text, fontSize: 15, paddingVertical: 12},
    add: {paddingHorizontal: 14, paddingVertical: 12},
    formError: {color: c.danger, marginHorizontal: 16, marginTop: 8, lineHeight: 18},
    clear: {alignItems: 'center', paddingVertical: 12},
    sectionRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16},
    tabs: {flexDirection: 'row', gap: 8, paddingHorizontal: 16},
    tab: {flex: 1, alignItems: 'center', paddingVertical: 10, backgroundColor: c.card, borderRadius: 8},
    tabOn: {backgroundColor: c.accentSoft},
    tabText: {color: c.muted, fontSize: 13, fontWeight: '700'},
    row: {flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 8, paddingRight: 12, backgroundColor: c.card, borderRadius: 8, overflow: 'hidden'},
    rowOn: {backgroundColor: c.accentSoft},
    rowTitle: {flex: 1, color: c.text, fontSize: 15, fontWeight: '700', paddingVertical: 12, paddingLeft: 12},
    rowValue: {color: c.muted, fontSize: 14, fontWeight: '800'},
    speed: {color: c.accent, fontSize: 12, fontWeight: '700'},
    speedDown: {color: c.danger},
    action: {color: c.accentDeep, fontSize: 13, fontWeight: '800', backgroundColor: c.card, paddingHorizontal: 12, paddingVertical: 8, marginTop: 10, borderRadius: 8, overflow: 'hidden'},
    input: {
      color: c.text,
      fontSize: 15,
      marginHorizontal: 16,
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: c.card,
      borderRadius: 8,
    },
    hint: {color: c.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10},
    more: {alignSelf: 'flex-start', marginLeft: 16, marginTop: 10, backgroundColor: c.card, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8},
    moreText: {color: c.accentDeep, fontWeight: '800', fontSize: 14},
    eraseText: {color: c.danger, fontWeight: '800', fontSize: 14},
    voteButton: {marginTop: 16, backgroundColor: c.accent, borderRadius: 8, paddingVertical: 12, alignItems: 'center'},
    voteButtonText: {color: c.onAccent, fontWeight: '800', fontSize: 15},
    check: {flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 12, paddingBottom: 10},
    box: {width: 18, height: 18, borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center'},
    boxOn: {backgroundColor: c.accent, borderColor: c.accent},
    tick: {color: c.onAccent, fontSize: 13, fontWeight: '800'},
    checkLabel: {color: c.text, flex: 1, lineHeight: 18, fontSize: 13},
    disabled: {opacity: 0.4},
    error: {color: c.danger, marginTop: 10, lineHeight: 18},
    page: {paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32},
    heroRow: {flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12},
    heroTitle: {color: c.text, fontSize: 22, fontWeight: '800', marginBottom: 10},
    name: {flex: 0, marginBottom: 0},
    version: {color: c.muted, fontSize: 11, fontWeight: '600'},
    blockTitle: {color: c.text, fontSize: 15, fontWeight: '800', marginTop: 16, marginBottom: 8},
    copy: {color: c.muted, fontSize: 15, lineHeight: 23, textAlign: 'justify'},
    body: {color: c.text, fontSize: 16, fontWeight: '700', marginBottom: 8},
    note: {color: c.muted, lineHeight: 20, marginBottom: 10},
    voteNote: {color: c.accentDeep, lineHeight: 20, marginTop: 12},
  });
}
