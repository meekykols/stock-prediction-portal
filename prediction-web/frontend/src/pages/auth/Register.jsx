import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Lock, Mail, Phone, Rocket, User } from 'lucide-react';
import AuthShell from './AuthShell';
import FormField from '../../components/ui/FormField';
import { register } from '../../store/authSlice';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function Register() {
  const { t } = useTranslation();
  useDocumentTitle(t('auth.signUp'));
  const { siteName } = useSiteConfig();
  const dispatch = useDispatch();
  const [params] = useSearchParams();
  const chosenPlan = params.get('plan');
  const loginLink = chosenPlan ? `/login?plan=${encodeURIComponent(chosenPlan)}` : '/login';

  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '', password: '', acceptTerms: false });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setErrors({});
    const result = await dispatch(register(form));
    setSubmitting(false);
    if (register.fulfilled.match(result)) {
      toast.success(`Welcome to ${siteName}!`);
      // GuestRoute redirects (to billing when a paid plan was chosen).
    } else {
      setErrors(result.payload?.fields || {});
      toast.error(result.payload?.message || 'Could not create account');
    }
  };

  return (
    <AuthShell
      title={t('auth.createAccount')}
      subtitle={t('auth.registerSubtitle', { siteName })}
      footer={<>{t('auth.haveAccount')} <Link to={loginLink} className="link link-primary font-medium">{t('auth.signIn')}</Link></>}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-1">
        <div className="grid gap-x-4 sm:grid-cols-2">
          <FormField label={t('auth.firstName')} name="firstName" icon={User} value={form.firstName} onChange={onChange} error={errors.firstName} autoComplete="given-name" required autoFocus />
          <FormField label={t('auth.lastName')} name="lastName" value={form.lastName} onChange={onChange} error={errors.lastName} autoComplete="family-name" required />
        </div>
        <FormField label={t('auth.email')} name="email" type="email" icon={Mail} value={form.email} onChange={onChange} error={errors.email} autoComplete="email" required />
        <FormField label={t('auth.phone')} name="phone" type="tel" icon={Phone} value={form.phone} onChange={onChange} error={errors.phone} autoComplete="tel" />
        <FormField label={t('auth.password')} name="password" type="password" icon={Lock} value={form.password} onChange={onChange} error={errors.password} hint="At least 8 characters with a letter and a number" autoComplete="new-password" required />
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" name="acceptTerms" className="checkbox checkbox-primary checkbox-sm mt-0.5" checked={form.acceptTerms} onChange={(e) => setForm((f) => ({ ...f, acceptTerms: e.target.checked }))} required />
          <span>
            I am 18 or older and I agree to the <Link to="/legal/terms" target="_blank" className="link link-primary">Terms of Service</Link> and <Link to="/legal/privacy" target="_blank" className="link link-primary">Privacy Policy</Link>, and I have read the <Link to="/legal/risk" target="_blank" className="link link-primary">Risk Disclosure</Link>.
          </span>
        </label>
        {errors.acceptTerms && <p className="text-sm text-error">{errors.acceptTerms}</p>}
        <button type="submit" className="btn btn-primary btn-block mt-6" disabled={submitting || !form.acceptTerms}>
          {submitting ? <span className="loading loading-spinner loading-sm" /> : <Rocket className="size-4" />} {t('auth.signUp')}
        </button>
      </form>
    </AuthShell>
  );
}
