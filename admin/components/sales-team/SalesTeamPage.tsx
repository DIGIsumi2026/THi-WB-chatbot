'use client'

import { useEffect, useLayoutEffect, useState } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { ShieldCheck, UsersRound } from 'lucide-react'
import styles from './SalesTeamPage.module.css'

type TeamMember = {
  id: string
  name: string
  email: string | null
  role: string
  isActive: boolean
  joinedAt: string | null
}

type TeamResponse = { members: TeamMember[] }

const colomboDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
})

export default function SalesTeamPage({ accessToken, refreshSignal }: {
  accessToken: string
  refreshSignal: number
}) {
  const [members, setMembers] = useState<TeamMember[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reducedMotion = useReducedMotion()
  const memberCount = members?.length ?? null
  const count = useMotionValue(0)
  const displayedCount = useTransform(count, value => Math.round(value).toLocaleString('en-US'))

  useLayoutEffect(() => {
    if (memberCount === null || reducedMotion) {
      count.jump(memberCount ?? 0)
      return
    }
    const animation = animate(count, memberCount, { duration: 0.8, ease: 'linear' })
    return () => animation.stop()
  }, [count, memberCount, reducedMotion])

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
        setMembers(result.members)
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
  }, [accessToken, refreshSignal])

  const entrance = reducedMotion ? false : { opacity: 0, y: 12 }

  return <div className={styles.page}>
    {error && <p className={styles.error} role="alert">{error}{members && ' · Showing the last loaded team.'}</p>}

    <motion.section className={styles.summary} initial={entrance} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, ease: 'easeOut' }} aria-label="Team summary">
      <div className={styles.summaryIcon}><UsersRound size={24} aria-hidden="true" /></div>
      <div>
        <h2>Sales Team Members</h2>
        <p>Staff accounts with dashboard access</p></div>
      <motion.strong className={styles.count} aria-label={memberCount === null ? undefined : `${memberCount} staff accounts`}>
        {memberCount === null ? '—' : reducedMotion ? memberCount.toLocaleString('en-US') : displayedCount}
      </motion.strong>
    </motion.section>

    <motion.section className={styles.directory} initial={entrance} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, delay: reducedMotion ? 0 : 0.1 }} aria-label="Sales team accounts">
      <header className={styles.directoryHead}>
        <div><h2>Current users</h2><p>Accounts registered for this dashboard</p></div>
        {members && <span className={styles.total}>{members.length} {members.length === 1 ? 'account' : 'accounts'}</span>}
      </header>
      <div className={styles.tableScroll}>
        <table>
          <thead><tr><th scope="col">User</th><th scope="col">Email</th>
            <th scope="col">Role</th><th scope="col">Joined</th><th scope="col">Access</th></tr></thead>
          <tbody>
            {members?.map(member => <tr key={member.id}>
              <td><span className={styles.avatar} aria-hidden="true">{member.name.slice(0, 1).toUpperCase()}</span>
                <strong>{member.name}</strong></td>
              <td>{member.email || 'Email unavailable'}</td>
              <td><span className={styles.role}><ShieldCheck size={15} aria-hidden="true" />{member.role}</span></td>
              <td>{member.joinedAt ? colomboDate.format(new Date(member.joinedAt)) : '—'}</td>
              <td><span className={member.isActive ? styles.active : styles.inactive}>
                {member.isActive ? 'Active' : 'Inactive'}</span></td>
            </tr>)}
            {!members && <tr><td colSpan={5}>{loading ? 'Loading staff accounts…' : 'Staff accounts unavailable.'}</td></tr>}
            {members?.length === 0 && <tr><td colSpan={5}>No staff accounts are visible to your login.</td></tr>}
          </tbody>
        </table>
      </div>
    </motion.section>
  </div>
}
