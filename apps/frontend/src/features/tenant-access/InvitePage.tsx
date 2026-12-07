import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  verifyInvitationEmail,
  clearFirebaseIdentity,
  firebaseError
} from '@/features/onboarding/firebase'
import { AuthenticatorCancelled, useAuthenticator } from '@/features/onboarding/components/useAuthenticator'
import { accessApi, centralLocation, useTenantAccessConfig } from './api'
function LegacyInvitePage() {
  const authenticator = useAuthenticator()
  const token = useRef(new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)
  async function accept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setMessage('')
    try {
      const password = String(new FormData(e.currentTarget).get('password') ?? '')
      const idToken = await authenticator.token("password", email.trim(), password)
      const result = await accessApi<{ tenantName: string }>('/accept-invitation', { token: token.current, idToken })
      window.history.replaceState(null, '', '/invite')
      setDone(true)
      setMessage(`Akses ke ${result.tenantName} berhasil ditambahkan.`)
    } catch (err) {
      if (!(err instanceof AuthenticatorCancelled)) setMessage(firebaseError(err) ?? (err instanceof Error ? err.message : 'Undangan belum dapat diterima.'))
    } finally {
      await clearFirebaseIdentity()
      setPending(false)
    }
  }
  async function verify(form: HTMLFormElement | null, register: boolean) {
    if (!form || pending || !form.reportValidity()) return
    setPending(true)
    setMessage('')
    try {
      await verifyInvitationEmail(email.trim(), String(new FormData(form).get('password') ?? ''), register)
      setMessage(
        'Periksa email verifikasi Anda. Setelah terverifikasi, kembali ke tautan ini dan pilih Terima undangan.'
      )
    } catch (err) {
      setMessage(firebaseError(err) ?? 'Belum dapat mengirim verifikasi.')
    } finally {
      await clearFirebaseIdentity()
      setPending(false)
    }
  }
  return (
    <main className='mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6'>
      {authenticator.dialog}
      <h1 className='text-2xl font-semibold'>Undangan koperasi</h1>
      <p>Masuk menggunakan akun dengan alamat email terverifikasi yang menerima undangan ini.</p>
      {done ? (
        <>
          <p role='status'>{message}</p>
          <a className='underline' href={centralLocation('/login')}>
            Masuk ke koperasi
          </a>
        </>
      ) : (
        <form onSubmit={(e) => void accept(e)} className='flex flex-col gap-4'>
          <Label htmlFor='invite-email'>Email</Label>
          <Input
            id='invite-email'
            type='email'
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete='username'
          />
          <Label htmlFor='invite-password'>Kata sandi</Label>
          <Input id='invite-password' name='password' type='password' autoComplete='current-password' required />
          <div className='flex flex-col gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={pending}
              onClick={(e) => void verify(e.currentTarget.form, true)}
            >
              Buat akun & kirim verifikasi
            </Button>
            <Button
              type='button'
              variant='ghost'
              disabled={pending}
              onClick={(e) => void verify(e.currentTarget.form, false)}
            >
              Kirim ulang verifikasi email
            </Button>
          </div>
          {message ? <p role='alert'>{message}</p> : null}
          <Button disabled={pending || !token.current}>{pending ? 'Memeriksa…' : 'Terima undangan'}</Button>
          {!token.current ? (
            <p role='alert'>Tautan undangan tidak lengkap. Minta tautan baru kepada pengelola.</p>
          ) : null}
        </form>
      )}
    </main>
  )
}


function LocalInvitePage() {
  const [tokens] = useState(() => new URLSearchParams(window.location.hash.slice(1)))
  const invitation = tokens.get('token')
  const emailToken = tokens.get('invitation')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    try {
      if (emailToken) {
        const password = String(new FormData(event.currentTarget).get('password') ?? '')
        const data = await accessApi<{ tenantName: string }>('/accept-local-invitation', { emailToken, password })
        setMessage(`Akses ke ${data.tenantName} berhasil ditambahkan.`)
      } else {
        await accessApi('/send-local-invitation', { token: invitation })
        setMessage('Buka tautan aktivasi yang dikirim ke email penerima undangan.')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Undangan belum dapat diterima.')
    } finally {
      setPending(false)
    }
  }

  return <main className='mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6'>
    <h1 className='text-2xl font-semibold'>Undangan koperasi</h1>
    {!invitation && !emailToken ? <p role='alert'>Tautan undangan tidak lengkap. Minta tautan baru kepada pengelola.</p>
      : message ? <><p role='status'>{message}</p>{emailToken && <a className='underline' href={centralLocation('/login')}>Masuk ke koperasi</a>}</>
      : <form onSubmit={submit} className='flex flex-col gap-3'>
        {emailToken ? <>
          <Label htmlFor='invited-password'>Buat kata sandi NexKop</Label>
          <Input id='invited-password' name='password' type='password' minLength={15} maxLength={72} autoComplete='new-password' required />
          <p className='text-sm text-muted-foreground'>Minimal 15 karakter.</p>
        </> : <p>Konfirmasi undangan melalui email yang ditetapkan oleh pengelola koperasi.</p>}
        {error && <p role='alert' className='text-destructive'>{error}</p>}
        <Button type='submit' disabled={pending}>{pending ? 'Memproses…' : emailToken ? 'Terima undangan' : 'Kirim tautan aktivasi'}</Button>
      </form>}
  </main>
}

export default function InvitePage() {
  const config = useTenantAccessConfig()
  if (config.isPending) return <p className='p-6' role='status'>Memuat undangan…</p>
  if (config.isError) return <p className='p-6' role='alert'>Undangan belum dapat dimuat. <button type='button' onClick={() => void config.refetch()}>Coba lagi</button></p>
  return config.data.localAccounts ? <LocalInvitePage /> : <LegacyInvitePage />
}
