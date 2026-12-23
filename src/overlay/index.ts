import { app } from 'electron';
import { ElectronStage } from './electron.ts';
import { OverlayController, type OverlayOptions } from './overlay.ts';

export type { OverlayOptions } from './overlay.ts';
export type { VoiceInfo } from './voice.ts';

/**
 * Call it in the Electron main process after app is ready. The result is the contract's Overlay plus
 * voice(), which says whether spoken text can be heard and in Slovak why not, prepare() for a faster first drawing,
 * and dispose() for the end of the app.
 */
export function createOverlay(o: OverlayOptions = {}): OverlayController {
  // Our windows come and go; without a listener Electron would quit when the last one closes.
  app.on('window-all-closed', () => {});
  return new OverlayController(new ElectronStage(), { ownPid: process.pid, ...o });
}
