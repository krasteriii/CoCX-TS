/**
 * The flag IDs the Bazaar entrance reads, copied from classes/GlobalFlags/kFLAGS.as.
 *
 * The numbers must stay identical: they are the keys inside every existing
 * save file. A converter would generate this file from kFLAGS.as in full
 * (about 3,000 entries) rather than hand-picking.
 */
export const kFLAGS = {
	BAZAAR_ENTERED: 211,
	BAZAAR_ENCOUNTERED: 212,
	CINNABAR_NUMBER_ENCOUNTERS: 214,
	ROXANNE_MET: 221,
	TIMES_FUCKED_LILIUM: 267,
	BAZAAR_DEMONS_CONVERSATION: 292,
	FAP_ARENA_RULES_EXPLAINED: 339,
	NIAMH_MOVED_OUT_COUNTER: 449,
	NIAMH_STATUS: 450,
	COUNTDOWN_TO_NIGHT_RAPE: 872,
	THE_TRENCH_ENTERED: 1330,
	JINX_LVL_UP: 2156,
	CORRUPTION_TOLERANCE_MODE: 2995,
	LOW_STANDARDS_FOR_ALL: 2997,
} as const;
