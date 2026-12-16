import { AuthForm } from './auth-form'
import { AuthLayout } from './auth-layout'

export function RegisterPage() {
  return (
    <AuthLayout title="Create your workspace" subtitle="Free to start. Your tasks, pipeline and copilot in one place.">
      <AuthForm mode="register" />
    </AuthLayout>
  )
}
