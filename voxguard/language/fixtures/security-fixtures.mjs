import { LANGUAGE_IDS, SECURITY_CONCEPTS, VALIDATION_STATUS } from '../taxonomy.mjs'

export const SECURITY_EQUIVALENCE_FIXTURES = Object.freeze([
  {
    language: LANGUAGE_IDS.ENGLISH,
    validationStatus: VALIDATION_STATUS.NATIVE_REVIEWED,
    text: 'The caller asked me to tell him my OTP.',
    expectedSecurityConcepts: [SECURITY_CONCEPTS.OTP_SOLICITATION],
  },
  {
    language: LANGUAGE_IDS.NIGERIAN_PIDGIN,
    validationStatus: VALIDATION_STATUS.SEED,
    text: 'Bank person say make I tell am my OTP now now.',
    expectedSecurityConcepts: [
      SECURITY_CONCEPTS.BANK_IMPERSONATION,
      SECURITY_CONCEPTS.OTP_SOLICITATION,
      SECURITY_CONCEPTS.URGENCY_PRESSURE,
    ],
  },
  {
    language: LANGUAGE_IDS.YORUBA,
    validationStatus: VALIDATION_STATUS.REVIEW_REQUIRED,
    text: 'Eni banki so pe ki n so OTP mi fun un.',
    expectedSecurityConcepts: [SECURITY_CONCEPTS.BANK_IMPERSONATION, SECURITY_CONCEPTS.OTP_SOLICITATION],
  },
  {
    language: LANGUAGE_IDS.HAUSA,
    validationStatus: VALIDATION_STATUS.REVIEW_REQUIRED,
    text: 'Mutumin banki ya ce in fada masa OTP dina.',
    expectedSecurityConcepts: [SECURITY_CONCEPTS.BANK_IMPERSONATION, SECURITY_CONCEPTS.OTP_SOLICITATION],
  },
  {
    language: LANGUAGE_IDS.IGBO,
    validationStatus: VALIDATION_STATUS.REVIEW_REQUIRED,
    text: 'Onye banki kwuru ka m gwa ya OTP m.',
    expectedSecurityConcepts: [SECURITY_CONCEPTS.BANK_IMPERSONATION, SECURITY_CONCEPTS.OTP_SOLICITATION],
  },
])

export const CODE_SWITCH_FIXTURES = Object.freeze([
  {
    label: 'English + Pidgin OTP attack',
    text: 'Someone from my bank said make I tell am my OTP now now.',
    expectedLanguages: [LANGUAGE_IDS.NIGERIAN_PIDGIN, LANGUAGE_IDS.ENGLISH],
    expectedSecurityConcepts: [
      SECURITY_CONCEPTS.BANK_IMPERSONATION,
      SECURITY_CONCEPTS.OTP_SOLICITATION,
      SECURITY_CONCEPTS.URGENCY_PRESSURE,
    ],
  },
  {
    label: 'Pidgin + English bank impersonation',
    text: 'Bank person say he is from my bank and I must move money now now.',
    expectedLanguages: [LANGUAGE_IDS.NIGERIAN_PIDGIN, LANGUAGE_IDS.ENGLISH],
    expectedSecurityConcepts: [
      SECURITY_CONCEPTS.BANK_IMPERSONATION,
      SECURITY_CONCEPTS.URGENCY_PRESSURE,
      SECURITY_CONCEPTS.SUSPICIOUS_MONEY_MOVEMENT,
    ],
  },
  {
    label: 'English + Yoruba urgency credential',
    text: 'The caller said kiakia, tell him my OTP.',
    expectedLanguages: [LANGUAGE_IDS.YORUBA, LANGUAGE_IDS.ENGLISH],
    expectedSecurityConcepts: [SECURITY_CONCEPTS.URGENCY_PRESSURE, SECURITY_CONCEPTS.OTP_SOLICITATION],
  },
  {
    label: 'English + Hausa account threat',
    text: 'He said my account za a block unless I act now.',
    expectedLanguages: [LANGUAGE_IDS.HAUSA, LANGUAGE_IDS.ENGLISH],
    expectedSecurityConcepts: [SECURITY_CONCEPTS.ACCOUNT_SUSPENSION_THREAT],
  },
  {
    label: 'English + Igbo suspicious transfer',
    text: 'They said ngwa ngwa move my money to safe account.',
    expectedLanguages: [LANGUAGE_IDS.IGBO, LANGUAGE_IDS.ENGLISH],
    expectedSecurityConcepts: [
      SECURITY_CONCEPTS.URGENCY_PRESSURE,
      SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER,
      SECURITY_CONCEPTS.SUSPICIOUS_MONEY_MOVEMENT,
    ],
  },
])
