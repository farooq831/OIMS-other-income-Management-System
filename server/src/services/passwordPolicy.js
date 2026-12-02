// Server-side password rules on top of the length rule in @skans/shared.
import { badRequest } from '../errors.js';

// Frequently used passwords of 8+ characters (shorter ones already fail the length rule),
// including local favourites. Owner decision 10 Nov 2026: a password MAY contain the username or the name
// (teachers use their ID), and the minimum length is 8. Compared case-insensitively with spaces removed.
const COMMON = new Set(
  `
12345678 123456789 11111111 00000000 87654321 password password1 passw0rd p@ssw0rd p@ssword iloveyou
qwertyui qwerty12 qwerty123 abcd1234 abc12345 admin123 admin1234 welcome1 letmein1 12341234 1q2w3e4r
pakistan pakistan1 karachi1 lahore123 bismillah student1 teacher1 skans123 skans1234
1234567890 0123456789 0987654321 1234512345 1122334455 1111111111 0000000000 1212121212 1231231231
123456789a a123456789 12345678910 12345678900 123456789123 1234567890a qwertyuiop qwertyuiop1
qwerty1234 qwerty12345 qwerty123456 1q2w3e4r5t 1qaz2wsx3edc zaq12wsxcde asdfghjkl1 asdfghjkl123
zxcvbnm123 password12 password123 password1234 password12345 passw0rd123 p@ssword123 p@ssw0rd123
password@123 password!23 mypassword1 mypassword123 iloveyou12 iloveyou123 iloveyou1234 princess12
sunshine12 football12 football123 baseball12 superman12 superman123 batman1234 welcome123
welcome1234 welcome@123 letmein123 changeme12 changeme123 administrator admin12345 admin123456
admin@1234 admin@12345 administrator1 abcdefghij abcd123456 abc1234567 abcdef1234 aaaaaaaaaa
pakistan12 pakistan123 pakistan1234 pakistan@123 pakistanzindabad lahore1234 karachi123
islamabad1 islamabad123 allahisgreat bismillah1 bismillah123 alhamdulillah mashallah1 subhanallah
virtualuniversity vuniversity skans12345 skansbooking student123 student1234 teacher123
computer12 computer123 internet123 samsung123 nokia12345 cricket123 cricket1234 pakistan2024
pakistan2025 pakistan2026 qwerty2024 qwerty2025 qwerty2026 summer2024 summer2025 summer2026
winter2025 winter2026 august1947 14august1947 9876543210 987654321a 1029384756 5555555555
`
    .split(/\s+/)
    .filter(Boolean),
);

const normalize = (s) => s.toLowerCase().replace(/\s+/g, '');

function isSequence(s) {
  const codes = [...s].map((c) => c.charCodeAt(0));
  const step = codes[1] - codes[0];
  return Math.abs(step) === 1 && codes.every((c, i) => i === 0 || c - codes[i - 1] === step);
}

// Returns a plain-English problem, or null when the password is acceptable.
export function passwordProblem(password) {
  const n = normalize(password);
  if (COMMON.has(n)) return 'This password is too common. Choose something harder to guess.';
  if (new Set(n).size <= 2) return 'Use more different characters in your password.';
  if (isSequence(n)) return 'Do not use a simple sequence like 1234567890 or abcdefghij.';
  return null;
}

export function assertGoodPassword(password, context, field = 'newPassword') {
  const problem = passwordProblem(password, context);
  if (problem) throw badRequest(problem, { [field]: problem });
}
