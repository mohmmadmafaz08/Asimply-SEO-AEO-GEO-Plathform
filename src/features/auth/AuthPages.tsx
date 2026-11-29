import { SignIn, SignUp } from '@clerk/react';
import { Navigate } from 'react-router-dom';
import { AuthFrame } from './AuthFrame';

export function LoginView() {
  return (
    <AuthFrame>
      <SignIn
        routing="hash"
        signUpUrl="/signup"
        forceRedirectUrl="/app/overview"
      />
    </AuthFrame>
  );
}

export function SignupView() {
  return (
    <AuthFrame>
      <SignUp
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
