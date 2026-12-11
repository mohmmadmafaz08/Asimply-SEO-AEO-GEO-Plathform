import { SignIn, SignUp } from '@clerk/react';
import { Navigate } from 'react-router-dom';
import { AuthFrame } from './AuthFrame';
import { CLERK_APPEARANCE } from './clerkAppearance';

export function LoginView() {
  return (
    <AuthFrame>
      <SignIn
        appearance={CLERK_APPEARANCE}
        routing="hash"
        signUpUrl="/signup"
        forceRedirectUrl="/app"
      />
    </AuthFrame>
  );
}

export function SignupView() {
  return (
    <AuthFrame>
      <SignUp
        appearance={CLERK_APPEARANCE}
        routing="hash"
        signInUrl="/login"
        forceRedirectUrl="/onboarding"
      />
    </AuthFrame>
  );
}

export function ForgotPasswordView() {
  return <Navigate to="/login" replace />;
}

export function VerifyEmailView() {
  return <Navigate to="/signup" replace />;
}
