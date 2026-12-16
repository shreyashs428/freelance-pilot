import { AuthForm } from './auth-form'
import { AuthLayout } from './auth-layout'

export function LoginPage() {
  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to pick up where you left off.">
      <AuthForm mode="login" />
    </AuthLayout>
  )
}
