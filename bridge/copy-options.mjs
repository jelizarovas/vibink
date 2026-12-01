const uuid = /^[a-f0-9-]{36}$/;
export function sanitizeCopySelection(value, redact) {
  if (!uuid.test(value?.id || '') || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 500) return null;
  return { id: value.id, text: redact(value.text,500) };
}
export function createCopyOptions(args, selection, redact, id, now=Date.now()) {
  if (!selection || args.selection_id !== selection.id) throw new Error('Copy selection changed. Read the current copySelection before proposing replacements.');
  if (!Array.isArray(args.options) || args.options.length < 1 || args.options.length > 8 || args.options.some(text=>typeof text!=='string'||!text.trim()||text.length>500)) throw new Error('Provide 1–8 plain-text alternatives, at most 500 characters each.');
  return { id, selectionId:selection.id, options:args.options.map(text=>redact(text,500)), expiresAt:new Date(now+120000).toISOString() };
}
export function sanitizeCopyChoice(value, options, now=Date.now()) {
  if (!options || value?.optionsId !== options.id || value.selectionId !== options.selectionId || !['chosen','cancelled','conflict','expired'].includes(value.status)) return null;
  if (value.status==='chosen' && (!Number.isInteger(value.index)||value.index<0||value.index>=options.options.length||Date.parse(options.expiresAt)<=now))return null;
  return {optionsId:options.id,selectionId:options.selectionId,status:value.status,...(value.status==='chosen'?{index:value.index,text:options.options[value.index]}:{})};
}
