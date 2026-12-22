'use client'

import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Pencil, Plus, ShieldCheck, UsersRound } from 'lucide-react'
import StaffEditor, { type TeamMember } from './StaffEditor'
import styles from './SalesTeamPage.module.css'

type TeamResponse = { members: TeamMember[]; canManage: boolean; currentUserId: string | null }

const colomboDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
})

export default function SalesTeamPage({ accessToken, refreshSignal }: {
  accessToken: string
  refreshSignal: number
}) {
  const [team, setTeam] = useState<TeamResponse | null>(null)
  const [editing, setEditing] = useState<TeamMember | 'new' | null>(null)
  const [localRefresh, setLocalRefresh] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)

    async function load() {
      try {
        const response = await fetch('/api/sales-team', {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store', signal: controller.signal,
        })
        const contentType = response.headers.get('content-type') ?? ''
        if (!contentType.includes('application/json')) throw new Error('Sales Team API is unavailable.')
        const result = await response.json() as TeamResponse | { error: string }
        if (!response.ok || 'error' in result) {
          throw new Error('error' in result ? result.error : 'Could not load the sales team.')
        }
        if (controller.signal.aborted) return
        setTeam(result)
        setError('')
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Could not load the sales team.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void load()
    return () => controller.abort()
  }, [accessToken, refreshSignal, localRefresh])

  const entrance = reducedMotion ? false : { opacity: 0, y: 12 }
  const members = team?.members ?? null

  return <div className={styles.page}>
    {error && <p className={styles.error} role="alert">{error}{members && ' · Showing the last loaded team.'}</p>}

    <motion.section className={styles.summary} initial={entrance} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, ease: 'easeOut' }} aria-label="Team summary">
      <div className={styles.summaryIcon}><UsersRound size={24} aria-hidden="true" /></div>
      <div><span className={styles.eyebrow}>THi DASHBOARD</span>
        <h2>Sales Team</h2>
        <p>Staff accounts with dashboard access</p></div>
      <strong className={styles.count} aria-label={`${members?.length ?? 0} staff accounts`}>
        {members ? members.length.toLocaleString('en-US') : '—'}
      </strong>
    </motion.section>

    <motion.section className={styles.directory} initial={entrance} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, delay: reducedMotion ? 0 : 0.1 }} aria-label="Sales team accounts">
      <header className={styles.directoryHead}>
        <div><h2>Current users</h2><p>Accounts registered for this dashboard</p></div>
        <div className={styles.headActions}>
          {members && <span className={styles.total}>{members.length} {members.length === 1 ? 'account' : 'accounts'}</span>}
          {team?.canManage && <button type="button" className={styles.addButton} onClick={() => setEditing('new')}>
            <Plus size={17} aria-hidden="true" /> Add user</button>}
        </div>
      </header>
      <div className={styles.tableScroll}>
        <table>
          <thead><tr><th scope="col">User</th><th scope="col">Email</th>
            <th scope="col">Role</th><th scope="col">Joined (SL)</th><th scope="col">Access</th>
            {team?.canManage && <th scope="col">Manage</th>}</tr></thead>
          <tbody>
            {members?.map(member => <tr key={member.id}>
              <td><span className={styles.avatar} aria-hidden="true">{member.name.slice(0, 1).toUpperCase()}</span>
                <strong>{member.name}{member.id === team?.currentUserId && <small className={styles.you}>You</small>}</strong></td>
              <td>{member.email || 'Email unavailable'}</td>
              <td><span className={styles.role}><ShieldCheck size={15} aria-hidden="true" />
                {member.role[0].toUpperCase() + member.role.slice(1)}</span></td>
              <td>{member.joinedAt ? colomboDate.format(new Date(member.joinedAt)) : '—'}</td>
              <td><span className={member.isActive ? styles.active : styles.inactive}>
                {member.isActive ? 'Active' : 'Inactive'}</span></td>
              {team?.canManage && <td><button type="button" className={styles.editButton}
                onClick={() => setEditing(member)} aria-label={`Edit ${member.name}`}><Pencil size={15} /> Edit</button></td>}
            </tr>)}
            {!members && <tr><td colSpan={team?.canManage ? 6 : 5}>{loading ? 'Loading staff accounts…' : 'Staff accounts unavailable.'}</td></tr>}
            {members?.length === 0 && <tr><td colSpan={team?.canManage ? 6 : 5}>No staff accounts are visible to your login.</td></tr>}
          </tbody>
        </table>
      </div>
    </motion.section>
    {editing && team?.canManage && <StaffEditor key={editing === 'new' ? 'new' : editing.id}
      member={editing === 'new' ? null : editing} currentUserId={team.currentUserId}
      accessToken={accessToken} onClose={() => setEditing(null)}
      onChanged={() => setLocalRefresh(value => value + 1)} />}
  </div>
}
