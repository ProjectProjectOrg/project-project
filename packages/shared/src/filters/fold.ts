const NON_ASCII = /[\u0080-\uffff]/
const FOLDS = /[\u00c0-\u024f\u1e00-\u1effς‘’]/g

const foldLetter = (letter: string) => {
  if (letter === "ς") return "σ"
  if (letter === "‘" || letter === "’") return "'"
  const [base = letter] = letter.normalize("NFD")
  return /[a-z]/.test(base) ? base : letter
}

export const foldText = (text: string) =>
  NON_ASCII.test(text)
    ? text
        .normalize("NFC")
        .replaceAll("İ", "I")
        .toLowerCase()
        .replace(FOLDS, foldLetter)
    : text.toLowerCase()
