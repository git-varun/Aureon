import {useConfirmClose} from '@/hooks/useConfirmClose';
import React, {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {toast} from 'react-hot-toast';
import {useApp} from '@/components/aureon/store';

const inputStyle = {
    width: '100%', padding: '9px 12px', borderRadius: 7,
    background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)',
    color: 'var(--ink-10)', fontSize: 13, fontFamily: 'var(--font-ui)', outline: 'none',
    boxSizing: 'border-box',
};

const Field = ({label, children, full}) => (
    <label style={{display: 'flex', flexDirection: 'column', gap: 6, gridColumn: full ? '1/-1' : 'auto'}}>
        <span style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>
            {label}
        </span>
        {children}
    </label>
);

export default function UserProfile({form, setForm, setIsDirty, isDirty}) {
    const navigate = useNavigate();
    const {profile, saveProfile,profileError,profileLoading,retryProfile} = useApp() || {};
    const [saving, setSaving] = useState(false);
    const [savedAt, setSavedAt] = useState(null);
    const [saveError,setSaveError]=useState('');
    const {requestClose,discardDialog}=useConfirmClose({dirty:isDirty,busy:saving,onClose:()=>{setIsDirty(false);navigate('/markets');}});

    const handleSave = async () => {
        if (!profile || !saveProfile || profileLoading || profileError) return;
        setSaving(true);setSaveError('');
        try {
            const nextProfile = {
                ...profile,
                first: form.first_name,
                last: form.last_name,
                phone: form.phone,
                bio: form.bio,
                riskProfile: form.risk_profile ? (form.risk_profile.charAt(0).toUpperCase() + form.risk_profile.slice(1)) : 'Balanced',
                workingArea: form.working_area,
                annualTarget: form.target_profit_pct,
                monthlySavings: form.monthly_saving,
                swingTrading: form.swing_trading_enabled,
            };
            await saveProfile(nextProfile);
            setSavedAt(new Date().toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'}));
            setIsDirty(false);
            toast.success('Profile saved');
        } catch (e) {
            setSaveError(e.message || 'Could not save your profile.');
            toast.error(e.message || 'Failed to update profile');
        } finally {
            setSaving(false);
        }
    };

    const updateForm = (updater) => {
        setForm(updater);
        setIsDirty(true);
    };

    if (!profile || !form) {
        return <div style={{padding: 40, textAlign: 'center', color: 'var(--ink-40)', fontSize: 13}}>Loading profile…</div>;
    }

    return (
        <><section className="layer-1" style={{padding: '22px 24px'}}>
            {profileError&&<div role="alert" className="flow-notice error">Could not load saved preferences. Displayed fields may be cached. <button onClick={retryProfile}>Retry profile</button></div>}
            {saveError&&<p role="alert" className="flow-notice error">{saveError} Your edits are kept. Try saving again.</p>}
            {isDirty&&<p role="status" className="research-note">Unsaved profile edits are kept while you navigate this session. Save changes to store them permanently.</p>}
            <div style={{display: 'flex', alignItems: 'flex-start', gap: 14, paddingBottom: 18, marginBottom: 18, borderBottom: '1px solid rgba(255,255,255,0.05)'}}>
                <div style={{
                    width: 44, height: 44, borderRadius: 10,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'linear-gradient(135deg,rgba(231,211,161,0.18),rgba(180,146,79,0.10))',
                    border: '1px solid rgba(201,168,106,0.28)', color: 'var(--aurum-100)',
                }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                    </svg>
                </div>
                <div>
                    <div style={{fontFamily: 'var(--font-heading)', fontSize: 15, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.01em'}}>
                        User Profile
                    </div>
                    <div style={{fontSize: 12, color: 'var(--ink-30)', marginTop: 2}}>Manage your personal information</div>
                </div>
            </div>

            {profile && (
                <>
                    {/* Identity */}
                    <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 12}}>Identity</div>
                    <div className="profile-fields" style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16}}>
                        <Field label="Email" full>
                            <input value={profile.email} disabled style={{...inputStyle, opacity: 0.55, cursor: 'not-allowed'}}/>
                        </Field>
                        <Field label="First name">
                            <input value={form.first_name} onChange={e => updateForm(f => ({...f, first_name: e.target.value}))} style={inputStyle} placeholder="e.g. Varun"/>
                        </Field>
                        <Field label="Last name">
                            <input value={form.last_name} onChange={e => updateForm(f => ({...f, last_name: e.target.value}))} style={inputStyle} placeholder="e.g. Sharma"/>
                        </Field>
                        <Field label="Phone" full>
                            <input value={form.phone} onChange={e => updateForm(f => ({...f, phone: e.target.value}))} style={inputStyle} placeholder="+91 98765 43210"/>
                        </Field>
                        <Field label="Bio" full>
                            <textarea value={form.bio} onChange={e => updateForm(f => ({...f, bio: e.target.value}))}
                                placeholder="About yourself…"
                                style={{...inputStyle, minHeight: 80, resize: 'vertical', lineHeight: 1.5}}/>
                        </Field>
                    </div>

                    {/* Investment profile */}
                    <div style={{fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, paddingTop: 22, paddingBottom: 12, marginTop: 8, borderTop: '1px solid rgba(255,255,255,0.06)'}}>Investment profile</div>
                    <div className="profile-fields" style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 14}}>
                        <Field label="Annual target %">
                            <div style={{fontSize: 11, color: 'var(--ink-40)', marginBottom: 6}}>Optional objective supplied to AI research.</div>
                            <div style={{position: 'relative'}}>
                                <input type="number" min="0" max="1000" step="0.1" value={form.target_profit_pct}
                                    onChange={e => updateForm(f => ({...f, target_profit_pct: e.target.value}))}
                                    placeholder="e.g. 20" style={{...inputStyle, paddingRight: 36}}/>
                                <span style={{position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: 'var(--ink-30)', fontFamily: 'var(--font-mono)', pointerEvents: 'none'}}>%</span>
                            </div>
                        </Field>
                        <Field label="Monthly savings (INR)">
                            <div style={{fontSize: 11, color: 'var(--ink-40)', marginBottom: 6}}>Optional monthly contribution objective supplied to AI research.</div>
                            <div style={{position: 'relative'}}>
                                <span style={{position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: 'var(--ink-30)', fontFamily: 'var(--font-mono)', pointerEvents: 'none'}}>₹</span>
                                <input type="number" min="0" step="100" value={form.monthly_saving}
                                    onChange={e => updateForm(f => ({...f, monthly_saving: e.target.value}))}
                                    placeholder="e.g. 25000" style={{...inputStyle, paddingLeft: 28}}/>
                            </div>
                        </Field>
                    </div>

                    {/* Trading activity navigation */}
                    <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginTop: 24, marginBottom: 12}}>Trading activity</div>
                    <div style={{display: 'flex', gap: 12}}>
                        <button onClick={() => navigate('/portfolio')} className="du3-cta ghost" style={{height: 34, padding: '0 16px', fontSize: 12.5}}>
                            → View Portfolio Analysis
                        </button>
                        <button onClick={requestClose} className="du3-cta ghost" style={{height: 34, padding: '0 16px', fontSize: 12.5}}>
                            → View Markets
                        </button>
                    </div>

                    <div style={{display: 'flex', alignItems: 'center', gap: 14, marginTop: 24}}>
                        <button onClick={handleSave} disabled={saving || profileLoading || !!profileError} className="du3-cta primary" style={{height: 34, padding: '0 16px'}}>
                            {saving ? (
                                <>
                                    <svg width="14" height="14" viewBox="0 0 24 24" style={{animation: 'spin 1s linear infinite'}}>
                                        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="40 80" strokeLinecap="round"/>
                                    </svg>
                                    Saving…
                                </>
                            ) : (
                                <>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
                                        <polyline points="17 21 17 13 7 13 7 21"/>
                                        <polyline points="7 3 7 8 15 8"/>
                                    </svg>
                                    Save profile
                                </>
                            )}
                        </button>
                        {savedAt && <span role="status" style={{fontSize: 11.5, color: 'var(--sage-500)'}}>✓ Saved at {savedAt}</span>}
                    </div>
                </>
            )}
            <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
        </section>{discardDialog}</>
    );
}
