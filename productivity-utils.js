export function v3Parse(line) {
  const match = line.trim().match(/^(?:(.*?)\s*[,;\t]\s*)?\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(?:[,;\t]|\s+)\s*-?\s*(\d+(?:\.\d{1,2})?)\s*%?$/);
  if (!match || Number(match[3])>100 || Number(match[2].replace(/,/g,''))>999999999.99) return null;
  return {name:(match[1]||'').slice(0,60),backer:match[2].replace(/,/g,''),discount:match[3]};
}

export function normalizePreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('Invalid preferences');
  const clean = {};
  for (const key of ['compact','hideMascot']) if (typeof raw[key] === 'boolean') clean[key] = raw[key];
  if (['single','batch'].includes(raw.mode)) clean.mode = raw.mode;
  if (Array.isArray(raw.presets)) clean.presets = [...new Set(raw.presets.filter(n=>typeof n==='number' && Number.isFinite(n) && n>=0 && n<=100 && Math.abs(n*100-Math.round(n*100))<1e-7))].slice(0,30);
  if (Array.isArray(raw.templates)) clean.templates = raw.templates.filter(t=>t && typeof t.name==='string' && t.name.trim() && t.name.length<=60 && typeof t.body==='string' && t.body.length<=4000 && t.body.includes('{fee}') && t.body.includes('{taxStatement}')).slice(0,30).map(({name,body})=>({name,body}));
  return clean;
}

export function readBackup(text) {
  if (typeof text !== 'string' || text.length > 300000) throw new RangeError('Backup too large');
  const data=JSON.parse(text);
  if (!data || data.format!=='backerfee-preferences' || data.version!==1 || !data.preferences) throw new TypeError('Unsupported backup');
  const preferences=normalizePreferences(data.preferences);
  if (!Object.keys(preferences).length) throw new TypeError('Empty backup');
  const theme=['dark','light'].includes(data.theme)?data.theme:null;
  const rate=typeof data.taxRate==='string' && /^\d+(?:\.\d{1,2})?$/.test(data.taxRate) && Number(data.taxRate)>0 && Number(data.taxRate)<=100 ? data.taxRate:null;
  const customDiscount=typeof data.customDiscount==='string' && /^\d+(?:\.\d{1,2})?$/.test(data.customDiscount) && Number(data.customDiscount)<=100 ? data.customDiscount:null;
  return {preferences,theme,rate,customDiscount};
}
