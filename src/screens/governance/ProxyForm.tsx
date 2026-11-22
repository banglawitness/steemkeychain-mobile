import {useEffect, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useVault} from '../../auth/VaultContext';
import AccountAvatar from '../../components/AccountAvatar';
import {executeRequest, failureMessage} from '../../browser/requests';
import ConfirmSheet from '../../components/ConfirmSheet';
import {loadGovernanceAccount} from '../../steem/governance';
import {Palette, useColors, useThemedStyles} from '../../theme';

export default function ProxyForm() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const {accounts, activeName, importAccounts} = useVault();
  const account = accounts.find(item => item.name === activeName);
  const [proxy, setProxy] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeName) return;
    setLoading(true);
    loadGovernanceAccount(activeName)
      .then(chain => setProxy(chain.proxy))
      .catch(cause => setError(failureMessage(cause)))
      .finally(() => setLoading(false));
  }, [activeName]);

  const nextProxy = clearing ? '' : draft.trim().replace(/^@/, '');

  const submit = async () => {
    if (!account) return;
    if (!clearing && !/^[a-z0-9.-]{3,16}$/.test(nextProxy)) {
      setError('Enter a Steem account name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await executeRequest({
        type: 'proxy',
        username: account.name,
        proxy: nextProxy,
      }, account, importAccounts);
      setProxy(nextProxy);
      setDraft('');
      setConfirming(false);
      setClearing(false);
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const shown = (proxy || draft).trim().replace(/^@/, '').toLowerCase();

  if (loading) return <ActivityIndicator color={colors.accent} style={styles.loader} />;

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <View style={styles.identity}>
          <AccountAvatar name={shown} size={36} />
          <View style={styles.identityCopy}>
            <Text style={styles.kicker}>{proxy ? 'Voting as' : 'No proxy'}</Text>
            <Text style={styles.name}>{proxy ? `@${proxy}` : shown ? `@${shown}` : 'You vote yourself'}</Text>
          </View>
        </View>
        <Text style={styles.lead}>
          {proxy
            ? 'Witness and proposal votes follow this account.'
            : 'Choose an account you trust. It votes in your place.'}
        </Text>
        {proxy ? (
          <>
            <View style={styles.hairline} />
            <Pressable
              style={styles.action}
              onPress={() => {
                if (!account?.keys.active) {
                  setError('This account has no active key.');
                  return;
                }
                setClearing(true);
                setConfirming(true);
              }}>
              <Text style={styles.dangerText}>Clear proxy</Text>
            </Pressable>
          </>
        ) : (
          <View style={styles.addBox}>
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Account name"
              placeholderTextColor={colors.muted}
            />
            <Pressable
              style={styles.set}
              onPress={() => {
                if (!account?.keys.active) {
                  setError('This account has no active key.');
                  return;
                }
                setClearing(false);
                setError('');
                setConfirming(true);
              }}>
              <Text style={styles.setText}>Set</Text>
            </Pressable>
          </View>
        )}
      </View>
      {error && !confirming ? <Text style={styles.error}>{error}</Text> : null}
      {confirming ? (
        <ConfirmSheet
          title={clearing ? 'Clear proxy' : 'Set proxy'}
          lines={[
            `Account @${activeName}`,
            clearing ? 'This account will vote for itself again.' : `Proxy @${nextProxy}`,
          ]}
          busy={busy}
          error={error}
          onCancel={() => { setConfirming(false); setClearing(false); setError(''); }}
          onConfirm={submit}
        />
      ) : null}
    </View>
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
    screen: {flex: 1, paddingTop: 12},
    loader: {marginTop: 16},
    card: {marginHorizontal: 16, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, ...lift(c)},
    identity: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 14},
    identityCopy: {flex: 1},
    kicker: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase'},
    name: {color: c.text, fontSize: 18, fontWeight: '800', marginTop: 2},
    lead: {color: c.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 14},
    addBox: {flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 14, marginBottom: 14, paddingLeft: 8, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.background},
    input: {flex: 1, color: c.text, fontSize: 15, paddingVertical: 12},
    set: {paddingHorizontal: 14, paddingVertical: 12},
    setText: {color: c.accentDeep, fontWeight: '800', fontSize: 15},
    hairline: {height: StyleSheet.hairlineWidth, backgroundColor: line},
    action: {alignItems: 'center', paddingVertical: 14},
    dangerText: {color: c.danger, fontWeight: '800', fontSize: 15},
    error: {color: c.danger, lineHeight: 20, paddingHorizontal: 16, paddingTop: 10},
  });
}
