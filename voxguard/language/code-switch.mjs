export function isCodeSwitched(detectedLanguages = []) {
  return new Set(detectedLanguages).size > 1
}

export function mergeLanguageDetections(detections = []) {
  const languages = []
  for (const detection of detections) {
    for (const language of detection?.detectedLanguages || []) {
      if (!languages.includes(language)) languages.push(language)
    }
  }
  return {
    detectedLanguages: languages,
    codeSwitched: isCodeSwitched(languages),
  }
}
