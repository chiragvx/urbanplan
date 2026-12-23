// The street standard of the open map (kept out of the road picker, so the engine doesn't load the picker).
import * as rm from '../assets/roadmodel';
import { ui } from './ctx';

type StandardId = rm.StandardId;

/** The street standard of the open map: set with the city, else from its region (Pune → USDG, Mumbai → SDG). */
export function mapStandard(): StandardId {
  const s = ui.doc?.meta.standard;
  return rm.isStandard(s) ? s : rm.standardFor(ui.app?.tile?.city);
}
export function setMapStandard(s: StandardId) { ui.app.setMeta({ standard: s }); }
