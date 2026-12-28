import { getPreference, putPreference } from './io/store.js';
import {
  AUTO_ADVANCE_OFF_MESSAGE,
  AUTO_ADVANCE_ON_MESSAGE,
  SINGLE_KEY_DISABLED_OFF_MESSAGE,
  SINGLE_KEY_DISABLED_ON_MESSAGE,
} from './ui/messages.js';

const AUTO_ADVANCE_PREFERENCE = 'autoAdvance';
const SINGLE_KEY_DISABLED_PREFERENCE = 'singleKeyDisabled';

export function createPreferenceController({
  onAutoAdvanceChange,
  onSingleKeyDisabledChange,
  onAnnounce,
}) {
  let autoAdvance = true;
  let singleKeyDisabled = false;
  let autoAdvanceSet = false;
  let singleKeySet = false;

  const setAutoAdvance = (value, { announce = true, persist = true } = {}) => {
    if (persist) autoAdvanceSet = true;
    autoAdvance = Boolean(value);
    onAutoAdvanceChange?.(autoAdvance);
    if (persist) void putPreference(AUTO_ADVANCE_PREFERENCE, autoAdvance);
    if (announce) {
      onAnnounce?.(
        autoAdvance ? AUTO_ADVANCE_ON_MESSAGE : AUTO_ADVANCE_OFF_MESSAGE,
      );
    }
  };
  const setSingleKeyDisabled = (
    value,
    { announce = true, persist = true } = {},
  ) => {
    if (persist) singleKeySet = true;
    singleKeyDisabled = Boolean(value);
    onSingleKeyDisabledChange?.(singleKeyDisabled);
    if (persist) {
      void putPreference(SINGLE_KEY_DISABLED_PREFERENCE, singleKeyDisabled);
    }
    if (announce) {
      onAnnounce?.(
        singleKeyDisabled
          ? SINGLE_KEY_DISABLED_ON_MESSAGE
          : SINGLE_KEY_DISABLED_OFF_MESSAGE,
      );
    }
  };

  onAutoAdvanceChange?.(autoAdvance);
  onSingleKeyDisabledChange?.(singleKeyDisabled);

  void getPreference(AUTO_ADVANCE_PREFERENCE, true).then((value) => {
    if (autoAdvanceSet) return;
    setAutoAdvance(value !== false, { announce: false, persist: false });
  });
  void getPreference(SINGLE_KEY_DISABLED_PREFERENCE, false).then((value) => {
    if (singleKeySet) return;
    setSingleKeyDisabled(value === true, { announce: false, persist: false });
  });

  return {
    getAutoAdvance: () => autoAdvance,
    isSingleKeyDisabled: () => singleKeyDisabled,
    setAutoAdvance,
    setSingleKeyDisabled,
  };
}
