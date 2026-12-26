
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LedgerlyBrand } from "@/components/icons";
import { signInWithGoogle, signUpWithEmail, signInWithEmail, sendPasswordResetEmail } from "@/lib/auth";
import { useRouter, useSearchParams } from "next/navigation";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { getAdditionalUserInfo } from "firebase/auth";
import { useAuth } from "@/hooks/use-auth";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog"
import { BudgetPortalPinSignIn } from "@/components/budget-portal/pin-sign-in";

const GoogleIcon = () => (
    <svg className="size-4" viewBox="0 0 48 48">
        <path fill="#FFC107" d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12s5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24s8.955,20,20,20s20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z" />
        <path fill="#FF3D00" d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z" />
        <path fill="#4CAF50" d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.222,0-9.657-3.356-11.303-8H6.306C9.656,39.663,16.318,44,24,44z" />
        <path fill="#1976D2" d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571l6.19,5.238C42.02,35.579,44,30.038,44,24C44,22.659,43.862,21.35,43.611,20.083z" />
    </svg>
);

function ForgotPasswordDialog() {
    const [email, setEmail] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const { toast } = useToast();

    const handlePasswordReset = async () => {
        if (!email) {
            toast({ variant: 'destructive', title: 'Email required', description: 'Please enter your email address.' });
            return;
        }
        try {
            await sendPasswordResetEmail(email);
            toast({ title: 'Reset link sent', description: 'Check your inbox for a link to reset your password.' });
            setIsOpen(false);
        } catch {
            toast({ variant: 'destructive', title: 'Error', description: 'Could not send password reset email. Please try again.' });
        }
    }

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <button type="button" className="mt-3 inline-flex min-h-11 items-center text-sm"><span className="text-link">Forgot password?</span></button>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Reset your password</DialogTitle>
                    <DialogDescription>We will email you a link to choose a new one.</DialogDescription>
                </DialogHeader>
                <div className="space-y-2">
                    <Label htmlFor="reset-email">Email</Label>
                    <Input
                        id="reset-email"
                        type="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        inputMode="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                                            />
                </div>
                <DialogFooter>
                    <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
                    <Button onClick={handlePasswordReset}>Send link</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}


export default function SignInPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { toast } = useToast();
    const { onboardingComplete } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleGoogleSignIn = async () => {
        setIsSubmitting(true);
        try {
            const result = await signInWithGoogle();
            const additionalInfo = getAdditionalUserInfo(result);
            // Instead of just checking isNewUser, we rely on our onboardingComplete state from the hook,
            // which is the single source of truth.
            if(additionalInfo?.isNewUser || !onboardingComplete) {
                router.push("/welcome");
            } else {
                router.push("/dashboard");
            }
        } catch (error) {
            console.error("Google Sign-In failed:", error);
            toast({
                variant: "destructive",
                title: "Sign-in failed",
                description: "Could not sign in with Google. Please try again."
            })
        } finally {
            setIsSubmitting(false);
        }
    };
    
    const handleEmailSignIn = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            await signInWithEmail(email, password);
            // The AuthLayout will handle redirection based on the onboardingComplete state.
            // We just need to trigger a state update.
        } catch (error: any) {
            console.error("Email Sign-in failed:", error)
            let description = "An unexpected error occurred. Please try again.";
            if (error.code === 'auth/invalid-credential' || error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') {
                description = "Invalid credentials. Please check your email and password.";
            } else if (error.code === 'auth/email-not-verified') {
                description = error.message;
            }
            toast({
                variant: "destructive",
                title: "Sign-in failed",
                description: description,
            })
        } finally {
            setIsSubmitting(false);
        }
    }

    const handleEmailSignUp = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            await signUpWithEmail(email, password);
            toast({
                title: "Check your email",
                description: "Your account was created. Open the verification link we sent, then return here to sign in.",
            });
        } catch (error: any) {
            console.error("Email Sign-up failed:", error)
            let description = "An unexpected error occurred. Please try again.";
            if (error.code === 'auth/email-already-in-use') {
                description = "This email is already in use. Please sign in instead.";
            } else if (error.code === 'auth/weak-password') {
                description = "Password is too weak. It should be at least 6 characters long.";
            }
            toast({
                variant: "destructive",
                title: "The account was not created",
                description: description,
            })
        } finally {
            setIsSubmitting(false);
        }
    }

    return (
        <main className="min-h-dvh px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))] sm:pt-20">
            <div className="mx-auto w-full max-w-sm">
                <LedgerlyBrand className="mb-10" />
                <h1 className="border-b border-rule pb-4 text-[1.375rem] font-semibold leading-tight">Sign in</h1>
                <form onSubmit={handleEmailSignIn} className="mt-6 space-y-4" aria-busy={isSubmitting}>
                    <div className="space-y-1.5">
                        <Label htmlFor="email">Email</Label>
                        <Input
                            id="email"
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            value={email}
                            onChange={e => setEmail(e.target.value)}
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="password">Password</Label>
                        <Input
                            id="password"
                            type="password"
                            autoComplete="current-password"
                            required
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                        />
                    </div>
                    <Button type="submit" className="h-11 w-full" disabled={isSubmitting}>
                        {isSubmitting ? 'Working…' : 'Sign in'}
                    </Button>
                </form>
                <Button className="mt-3 h-11 w-full gap-2" variant="outline" onClick={handleGoogleSignIn} disabled={isSubmitting}>
                    <GoogleIcon />
                    Sign in with Google
                </Button>
                <p className="sr-only" role="status" aria-live="polite">
                    {isSubmitting ? "Authentication in progress" : ""}
                </p>
                <ForgotPasswordDialog />

                <div className="mt-6 border-t border-rule pt-6">
                    <p className="mb-3 text-sm text-muted-foreground">Invited to see a budget? You do not need an account.</p>
                    <BudgetPortalPinSignIn defaultOpen={searchParams.get("budget") === "1"} />
                </div>

                <div className="mt-6 border-t border-rule pt-6">
                    <p className="mb-3 text-sm text-muted-foreground">New to Ledgerly Pro? Fill in an email and password above, then create the account.</p>
                    <Button type="button" variant="outline" className="h-11 w-full" onClick={handleEmailSignUp} disabled={isSubmitting}>Create account</Button>
                </div>

                <p className="mt-8 text-sm text-muted-foreground">
                    By continuing, you agree to the{" "}
                    <Link className="text-link" href="/terms">terms</Link>{" "}
                    and the{" "}
                    <Link className="text-link" href="/privacy">privacy policy</Link>.
                </p>
            </div>
        </main>
    );
}
