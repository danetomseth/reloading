import { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, F, R, alpha } from '../lib/theme';
import { tick } from '../lib/feedback';
import {
  POWDERS, Bullet, bulletDiameters, bulletsForDiameter, diameterLabel,
  suggestDiameter, computeSD,
} from '../lib/reloadData';
import { ManualCartridge, ManualBullet, ManualRow, points, range } from '../lib/manualData';
import { Item } from './Form';
import { PickerItem, Sheet, SheetGroup, SheetRow } from './Sheet';

// ── Powder: a form row that opens a searchable list (any name can be typed) ───
const POWDER_OPTIONS = POWDERS.map(p => ({ key: p, label: p }));

export function PowderInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <PickerItem label="Powder" title="Powder" value={value} placeholder="Choose"
      options={POWDER_OPTIONS} selected={value || null} onSelect={onChange}
      searchable searchPlaceholder="Search, or type a powder name" onCustom={onChange} />
  );
}

// ── Bullet library: pick a caliber group → a bullet → fills the form ──────────
export function BulletLibrary({ caliber, onPick }: { caliber?: string; onPick: (b: Bullet) => void }) {
  const [open, setOpen] = useState(false);
  const dias = bulletDiameters();
  const [dia, setDia] = useState<number>(suggestDiameter(caliber || '') ?? dias[0]);

  // follow the load's caliber when it maps to a group we have
  useEffect(() => {
    const g = suggestDiameter(caliber || '');
    if (g) setDia(g);
  }, [caliber]);

  const list = bulletsForDiameter(dia);

  return (
    <>
      <Item icon="library-outline" tint={C.accent} label="Bullet library" sub="Pick a bullet to fill in its name, weight and BC"
        onPress={() => setOpen(true)} />
      <Sheet visible={open} onClose={() => setOpen(false)} title="Bullet library"
        header={
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.calScroll}
            contentContainerStyle={{ paddingHorizontal: 16 }} keyboardShouldPersistTaps="handled">
            {dias.map(d => (
              <TouchableOpacity key={d} style={[styles.calChip, dia === d && styles.calChipOn]} activeOpacity={0.7}
                onPress={() => { tick(); setDia(d); }} accessibilityRole="button" accessibilityState={{ selected: dia === d }}>
                <Text style={[styles.calChipText, dia === d && styles.calChipTextOn]}>{diameterLabel(d)}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        }>
        <SheetGroup>
          {list.map((b, i) => (
            <SheetRow key={`${b.mfr}-${b.model}-${b.weight}-${i}`} first={i === 0}
              label={`${b.weight} gr ${b.mfr} ${b.model}`}
              sub={[b.bcG1 != null ? `G1 ${b.bcG1}` : '', b.bcG7 != null ? `G7 ${b.bcG7}` : '', `SD ${computeSD(b.weight, b.diameter)}`].filter(Boolean).join(' · ')}
              onPress={() => { onPick(b); setOpen(false); }} />
          ))}
        </SheetGroup>
        {list.length === 0 ? <Text style={styles.none}>No bullets listed for this caliber yet. Type the bullet in by hand.</Text> : null}
      </Sheet>
    </>
  );
}

// ── Manual data: published charges for this cartridge + bullet ───────────────
export function ManualDataCard({ cartridge: c, bullet: b, row, charge, onPowder, onCharge, onCaseData, onLadder }: {
  cartridge: ManualCartridge; bullet: ManualBullet; row: ManualRow | null; charge?: string;
  onPowder: (p: string) => void; onCharge: (c: string) => void; onCaseData: () => void; onLadder: () => void;
}) {
  const rg = row ? range(b, row) : null;
  const cur = parseFloat(charge || '');
  const over = rg != null && !/\d\s*[-–]\s*\d/.test(charge || '') && cur > rg.max.charge;
  const spec = [c.barrel && `${c.barrel} barrel`, c.primer, c.case && `${c.case} brass`, b.col && `COL ${b.col.toFixed(3)}"`].filter(Boolean).join(' · ');

  return (
    <View style={styles.md}>
      <View style={styles.libHead}>
        <Ionicons name="book-outline" size={17} color={C.accent} />
        <Text style={styles.libTitle}>{c.source} · {c.name}</Text>
      </View>
      <Text style={styles.mdSub}>{b.weight} gr {b.mfr} {b.model}{spec ? `  ·  ${spec}` : ''}</Text>

      {row && rg ? (
        <>
          <Text style={styles.mdRange}>
            {row.powder}: start {rg.start.charge.toFixed(1)} gr ({rg.start.velocity} fps), max {rg.max.charge.toFixed(1)} gr ({rg.max.velocity} fps)
          </Text>
          <View style={styles.mdChips}>
            {points(b, row).map((p, i, all) => {
              const isMax = i === all.length - 1;
              return (
                <TouchableOpacity key={p.velocity} style={[styles.mdChip, isMax && styles.mdChipMax]} onPress={() => onCharge(p.charge.toFixed(1))}>
                  <Text style={[styles.mdChipGr, isMax && { color: C.red }]}>{p.charge.toFixed(1)}</Text>
                  <Text style={styles.mdChipFps}>{isMax ? `MAX · ${p.velocity}` : p.velocity}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {over && <Text style={styles.mdWarn}>{charge} gr is above the published max of {rg.max.charge.toFixed(1)} gr.</Text>}
          <View style={styles.mdBtns}>
            <TouchableOpacity style={styles.mdBtn} onPress={onLadder}><Text style={styles.mdBtnText}>Plan a ladder from start to max</Text></TouchableOpacity>
            <TouchableOpacity style={styles.mdBtn} onPress={onCaseData}><Text style={styles.mdBtnText}>Fill case data</Text></TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.mdHint}>Pick a powder from this manual:</Text>
          {b.rows.map(r => {
            const x = range(b, r);
            return (
              <TouchableOpacity key={r.powder} style={styles.bRow} onPress={() => onPowder(r.powder)}>
                <Text style={[styles.bName, { flex: 1 }]}>{r.powder}</Text>
                {x && <Text style={styles.bSpec}>{x.start.charge.toFixed(1)}–{x.max.charge.toFixed(1)} gr · to {x.max.velocity} fps</Text>}
              </TouchableOpacity>
            );
          })}
          <View style={styles.mdBtns}>
            <TouchableOpacity style={styles.mdBtn} onPress={onCaseData}><Text style={styles.mdBtnText}>Fill case data</Text></TouchableOpacity>
          </View>
        </>
      )}
      <Text style={styles.mdFoot}>Tested in a {c.testRifle?.toLowerCase() || 'test rifle'}. Start low and work up; your rifle may reach pressure before the listed max.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  calScroll:  { flexGrow: 0, marginBottom: 10 },
  calChip:    { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: C.sheetCard, marginRight: 8, minHeight: 36, justifyContent: 'center' },
  calChipOn:  { backgroundColor: alpha(C.accent, 0.2) },
  calChipText:   { color: C.textSoft, fontSize: 15, fontFamily: F.medium },
  calChipTextOn: { color: C.accent, fontFamily: F.semibold },
  none:       { fontFamily: F.regular, fontSize: 15, color: C.textSoft, textAlign: 'center', paddingVertical: 24, lineHeight: 21 },

  libHead:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  libTitle:   { color: C.text, fontSize: 15, fontFamily: F.bold, flex: 1 },
  bRow:       { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, minHeight: 46, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  bName:      { color: C.text, fontSize: 16, fontFamily: F.semibold },
  bSpec:      { fontFamily: F.regular, color: C.textSoft, fontSize: 13, marginTop: 2 },

  md:         { backgroundColor: C.card, borderRadius: R.lg, padding: 14, marginTop: 12 },
  mdSub:      { fontFamily: F.regular, color: C.textSoft, fontSize: 13, marginTop: 4, lineHeight: 18 },
  mdRange:    { color: C.text, fontSize: 15, fontFamily: F.semibold, marginTop: 10, lineHeight: 21 },
  mdHint:     { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 10, marginBottom: 4 },
  mdChips:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  mdChip:     { paddingHorizontal: 12, paddingVertical: 7, borderRadius: R.md, backgroundColor: C.surface, alignItems: 'center', minWidth: 58, minHeight: 44, justifyContent: 'center' },
  mdChipMax:  { backgroundColor: alpha(C.red, 0.16) },
  mdChipGr:   { color: C.text, fontSize: 16, fontFamily: F.numBold, fontVariant: ['tabular-nums'] },
  mdChipFps:  { fontFamily: F.regular, color: C.textSoft, fontSize: 11, marginTop: 1 },
  mdWarn:     { color: C.red, fontSize: 14, fontFamily: F.semibold, marginTop: 10, lineHeight: 19 },
  mdBtns:     { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  mdBtn:      { backgroundColor: alpha(C.accent, 0.16), borderRadius: R.md, paddingHorizontal: 14, paddingVertical: 10, minHeight: 40, justifyContent: 'center' },
  mdBtnText:  { color: C.accent, fontFamily: F.semibold, fontSize: 15 },
  mdFoot:     { fontFamily: F.regular, color: C.muted, fontSize: 12, marginTop: 10, lineHeight: 17 },
});
