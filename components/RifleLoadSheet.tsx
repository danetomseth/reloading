// One sheet to choose the rifle and the load together: used by the range
// screen and the solver, where both are needed before anything can be shown.
import { StyleSheet, Text } from 'react-native';
import { Sheet, SheetGroup, SheetRow as Row } from './Sheet';
import { C, F, statusColor } from '../lib/theme';
import type { Load, Rifle } from '../lib/supabase';
import { belongsTo } from '../lib/loadIds';
import { RANK, headline, recipe } from '../lib/metrics';

export const loadTitle = (l: Partial<Load>) =>
  l.load_id || (l.lot_number ? `Lot ${l.lot_number}` : [l.bullet, l.bullet_wt ? `${l.bullet_wt}gr` : ''].filter(Boolean).join(' ') || 'Load');

export const bestLoad = (ls: Load[]): Load | undefined =>
  [...ls].sort((a, b) => (RANK[b.status] ?? 1) - (RANK[a.status] ?? 1))[0];

export function RifleLoadSheet({ visible, onClose, rifles, loads, rifleId, loadId, onRifle, onLoad, manual }: {
  visible: boolean; onClose: () => void; rifles: Rifle[]; loads: Load[];
  rifleId: string; loadId: string;
  onRifle: (id: string) => void; onLoad: (id: string) => void;
  manual?: boolean;   // offer "No rifle" for typing numbers by hand
}) {
  const rifle = rifles.find(r => r.id === rifleId);
  const rifleLoads = rifle ? loads.filter(l => belongsTo(l, rifle)) : [];
  return (
    <Sheet visible={visible} onClose={onClose} title="Rifle and load">
      <Text style={st.label}>Rifle</Text>
      <SheetGroup>
        {manual ? (
          <Row first label="No rifle" sub="Type the bullet and rifle numbers by hand" on={!rifleId} onPress={() => onRifle('')} />
        ) : null}
        {rifles.map((r, i) => {
          const n = loads.filter(l => belongsTo(l, r)).length;
          return (
            <Row key={r.id} first={i === 0 && !manual} label={r.name}
              sub={[r.caliber, `${n} load${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
              on={r.id === rifleId} onPress={() => onRifle(r.id)} />
          );
        })}
        {rifles.length === 0 && !manual ? <Text style={st.empty}>No rifles yet. Add one from the Rifles tab.</Text> : null}
      </SheetGroup>

      {rifle ? (
        <>
          <Text style={[st.label, { marginTop: 18 }]}>Load for {rifle.name}</Text>
          <SheetGroup>
            {rifleLoads.length === 0
              ? <Text style={st.empty}>This rifle has no loads yet.</Text>
              : rifleLoads.map((l, i) => (
                <Row key={l.id} first={i === 0} dot={statusColor(l.status)} label={loadTitle(l)} sub={recipe(l) || l.status}
                  right={headline(l)} on={l.id === loadId} onPress={() => { onLoad(l.id); onClose(); }} />
              ))}
          </SheetGroup>
        </>
      ) : null}
    </Sheet>
  );
}

const st = StyleSheet.create({
  label: { fontFamily: F.semibold, fontSize: 14, color: C.textSoft, marginBottom: 8, marginLeft: 4 },
  empty: { fontFamily: F.regular, fontSize: 15, color: C.textSoft, padding: 16, lineHeight: 21 },
});
