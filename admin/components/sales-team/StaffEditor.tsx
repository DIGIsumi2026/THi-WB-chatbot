'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import styles from './SalesTeamPage.module.css'

export type Role = 'admin' | 'manager' | 'agent'
export type TeamMember = {
  id: string; name: string; email: string | null; role: Role
  isActive: boolean; joinedAt: string | null; version: number
}

async function result<T>(response: Response): Promise<T> {
  const value: unknown = await response.json()
  if (!response.ok) throw new Error((value as { error?: string })?.error || 'Request failed.')
  return value as T
}

export default function StaffEditor({ member, currentUserId, accessToken, onClose, onChanged }: {
  member: TeamMember | null; currentUserId: string | null; accessToken: string
  onClose: () => void; onChanged: () => void
}) {
  const [name, setName] = useState(member?.name ?? '')
  const [email, setEmail] = useState(member?.email ?? '')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [role, setRole] = useState<Role>(member?.role ?? 'agent')
  const [active, setActive] = useState(member?.isActive ?? true)
  const [version, setVersion] = useState(member?.version ?? 1)
  const [savedEmail, setSavedEmail] = useState(member?.email ?? '')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const firstInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    firstInput.current?.focus()
    const prior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prior }
  }, [])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || created) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/sales-team', {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), role, password }),
      })
      await result(response)
      setCreated(true)
      setNotice('Account created. Share the temporary password privately. It will disappear when this form closes.')
      onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create the user.') }
    finally { setBusy(false) }
  }

  async function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!member || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/sales-team', {
        method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'profile', id: member.id, name: name.trim(), role, isActive: active, version }),
      })
      const updated = await result<{ version: number }>(response)
      setVersion(updated.version); setNotice('Staff details saved.'); onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save staff details.') }
    finally { setBusy(false) }
  }

  async function updateEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!member || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/sales-team', {
        method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'email', id: member.id, email: email.trim(), version }),
      })
      const updated = await result<{ version: number }>(response)
      setVersion(updated.version); setSavedEmail(email.trim().toLowerCase())
      setNotice('Sign-in email changed. The user should use the new address to sign in.'); onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not change sign-in email.') }
    finally { setBusy(false) }
  }

  return <div className={styles.overlay} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}
    onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose() }}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="staff-dialog-title">
      <header className={styles.dialogHead}><div><h2 id="staff-dialog-title">{member ? `Edit ${member.name}` : 'Add dashboard user'}</h2>
        <p>{member ? 'Edit this staff account.' : 'Create a sign-in account and assign its role.'}</p></div>
        <button type="button" aria-label="Close" onClick={onClose} disabled={busy}><X size={20} /></button></header>
      <div className={styles.dialogBody}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && <p className={styles.success} role="status">{notice}</p>}
        {!member ? <form onSubmit={create} className={styles.form}>
          <label>User name<input ref={firstInput} value={name} maxLength={100} required disabled={busy || created}
            onChange={event => setName(event.target.value)} /></label>
          <label>Sign-in email<input type="email" value={email} maxLength={254} required disabled={busy || created}
            onChange={event => setEmail(event.target.value)} /></label>
          <label>Role<select value={role} disabled={busy || created} onChange={event => setRole(event.target.value as Role)}>
            <option value="agent">Agent</option><option value="manager">Manager</option><option value="admin">Admin</option>
          </select></label>
          <label>Temporary password<span className={styles.passwordRow}>
            <input type={visible ? 'text' : 'password'} value={password} minLength={12} maxLength={128}
              autoComplete="new-password" required disabled={busy || created}
              onChange={event => setPassword(event.target.value)} />
            <button type="button" aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </span></label>
          <p className={styles.help}>Use at least 12 characters. Share the password privately; the dashboard does not email it or force a password change.</p>
          <div className={styles.formActions}><button type="button" onClick={onClose} disabled={busy}>{created ? 'Done' : 'Cancel'}</button>
            {!created && <button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button>}</div>
        </form> : <>
          <form onSubmit={updateProfile} className={styles.form}>
            <h3>Staff details</h3>
            <label>Full name<input ref={firstInput} value={name} maxLength={100} required disabled={busy}
              onChange={event => setName(event.target.value)} /></label>
            <label>Role<select value={role} disabled={busy} onChange={event => setRole(event.target.value as Role)}>
              <option value="agent" disabled={member.id === currentUserId}>Agent</option>
              <option value="manager" disabled={member.id === currentUserId}>Manager</option>
              <option value="admin">Admin</option>
            </select></label>
            <label className={styles.switch}><input type="checkbox" checked={active}
              disabled={busy || member.id === currentUserId}
              onChange={event => setActive(event.target.checked)} /> Active dashboard access</label>
            {member.id === currentUserId && <p className={styles.help}>You cannot remove your own admin access.</p>}
            <div className={styles.formActions}><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div>
          </form>
          <form onSubmit={updateEmail} className={`${styles.form} ${styles.emailForm}`}>
            <h3>Sign-in email</h3>
            <label>Email<input type="email" value={email} maxLength={254} required disabled={busy}
              onChange={event => setEmail(event.target.value)} /></label>
            <p className={styles.help}>This changes the Supabase Auth sign-in address immediately.</p>
            <div className={styles.formActions}><button type="submit" disabled={busy || email.trim().toLowerCase() === savedEmail.toLowerCase()}>
              {busy ? 'Saving…' : 'Change email'}</button></div>
          </form>
        </>}
      </div>
    </section>
  </div>
}
