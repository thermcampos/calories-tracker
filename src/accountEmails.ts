// Password reset and email verification. Both work through a link Appwrite emails,
// which brings the user back to the app with ?action=...&userId=...&secret=...
import swal from 'sweetalert';
import { account } from './appwrite';
import { closeAuthModal, showLoginForm } from './auth';
import { clearCachedUser } from './userCache';
import { getButtonById, getDivById, getInputById } from './utils/domUtils';
import { hideLoading, showLoading } from './Utils';

// The host must be a web platform registered in the Appwrite project
const linkTo = (action: 'recover' | 'verify') =>
  `${window.location.origin}${window.location.pathname}?action=${action}`;

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function sendVerificationEmail() {
  await account.createEmailVerification({ url: linkTo('verify') });
}

export function showVerificationNotice(verified: boolean) {
  getDivById('verify-notice').classList.toggle('hidden', verified);
}

async function handleResendVerification() {
  const button = getButtonById('resendVerificationBtn');
  button.disabled = true;
  try {
    await sendVerificationEmail();
    swal('Check your inbox', 'We sent you a link to verify your email.', 'success');
  } catch (error) {
    console.error('Send verification error:', error);
    swal('Oh no!', 'Sending the email failed: ' + messageOf(error), 'error');
  } finally {
    button.disabled = false;
  }
}

function openPasswordModal(form: 'forgot' | 'reset') {
  getDivById('forgot-form').classList.toggle('hidden', form !== 'forgot');
  getDivById('reset-form').classList.toggle('hidden', form !== 'reset');
  getDivById('password-modal').classList.remove('hidden');
}

async function handleForgotPassword(e: SubmitEvent) {
  e.preventDefault();
  showLoading();

  // The same answer either way, so this form does not reveal who has an account
  const sent = () => swal('Check your inbox', 'If that email has an account, we sent it a link to reset the password.', 'success');
  try {
    await account.createRecovery({ email: getInputById('forgotEmail').value, url: linkTo('recover') });
    getDivById('password-modal').classList.add('hidden');
    sent();
  } catch (error) {
    const { type } = error as { type?: string };
    if (type === 'user_not_found' || type === 'user_blocked') {
      getDivById('password-modal').classList.add('hidden');
      sent();
    } else {
      console.error('Password recovery error:', error);
      swal('Oh no!', 'Sending the email failed: ' + messageOf(error), 'error');
    }
  } finally {
    hideLoading();
  }
}

function askForNewPassword(userId: string, secret: string) {
  const form = document.getElementById('resetPasswordForm') as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const password = getInputById('newPassword').value;
    if (password !== getInputById('confirmPassword').value) {
      swal('Hey!', 'The passwords do not match.', 'error');
      return;
    }

    showLoading();
    try {
      await account.updateRecovery({ userId, secret, password });
      await clearCachedUser();
      hideLoading();
      await swal('Password changed', 'You can now use your new password.', 'success');
      window.location.reload();
    } catch (error) {
      hideLoading();
      console.error('Password reset error:', error);
      swal('Oh no!', 'Changing the password failed: ' + messageOf(error), 'error');
    }
  };
  openPasswordModal('reset');
}

export function setupPasswordAndVerification() {
  document.getElementById('showForgot')!.addEventListener('click', (e) => {
    e.preventDefault();
    closeAuthModal();
    getInputById('forgotEmail').value = getInputById('loginEmail').value;
    openPasswordModal('forgot');
  });
  document.getElementById('forgotPasswordForm')!.addEventListener('submit', handleForgotPassword);
  document.getElementById('backToLogin')!.addEventListener('click', (e) => {
    e.preventDefault();
    getDivById('password-modal').classList.add('hidden');
    showLoginForm();
  });
  getButtonById('close-password-modal').addEventListener('click', () => {
    getDivById('password-modal').classList.add('hidden');
  });
  getButtonById('resendVerificationBtn').addEventListener('click', handleResendVerification);
}

// Acts on an emailed link. Returns true when the page is now asking for a new
// password, so the app must not start underneath it.
export async function handleEmailLink(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  const action = params.get('action');
  const userId = params.get('userId');
  const secret = params.get('secret');
  if ((action !== 'recover' && action !== 'verify') || !userId || !secret) return false;

  // The secret must not stay in the address bar or the history
  window.history.replaceState(null, '', window.location.pathname);

  if (action === 'recover') {
    askForNewPassword(userId, secret);
    return true;
  }

  try {
    await account.updateEmailVerification({ userId, secret });
    // The cached user still says unverified
    await clearCachedUser();
    swal('Email verified', 'Thank you.', 'success');
  } catch (error) {
    console.error('Email verification error:', error);
    swal('Oh no!', 'This verification link is invalid or has expired. Log in to send a new one.', 'error');
  }
  return false;
}
