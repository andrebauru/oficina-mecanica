import { FormControl, InputLabel, Select, MenuItem } from '@mui/material';
import { useLanguage } from './LanguageContext';
export type DocumentLanguage = 'ja' | 'pt' | 'en' | 'fil' | 'vi' | 'id';
export const defaultDocumentLanguages: DocumentLanguage[] = ['ja', 'pt'];
export const documentLanguageOptions: Array<{ value: DocumentLanguage; label: string }> = [
  { value: 'ja', label: '日本語' }, { value: 'pt', label: 'Português' }, { value: 'en', label: 'English' },
  { value: 'fil', label: 'Filipino' }, { value: 'vi', label: 'Tiếng Việt' }, { value: 'id', label: 'Bahasa Indonesia' },
];
export const normalizeDocumentLanguages = (values: DocumentLanguage[]): DocumentLanguage[] => ['ja', ...new Set(values.filter(value => value !== 'ja'))];
export default function DocumentLanguages({ value, onChange }: { value: DocumentLanguage[]; onChange: (value: DocumentLanguage[]) => void }) {
  const { t } = useLanguage();
  return <FormControl fullWidth margin="dense">
    <InputLabel id="document-languages-label">{t('idiomasDocumento')}</InputLabel>
    <Select multiple labelId="document-languages-label" label={t('idiomasDocumento')} value={value}
      onChange={event => onChange(normalizeDocumentLanguages(typeof event.target.value === 'string' ? event.target.value.split(',') as DocumentLanguage[] : event.target.value))}
      renderValue={selected => documentLanguageOptions.filter(option => selected.includes(option.value)).map(option => option.label).join(' / ')}>
      {documentLanguageOptions.map(option => <MenuItem key={option.value} value={option.value} disabled={option.value === 'ja'}>{option.label}</MenuItem>)}
    </Select>
  </FormControl>;
}
