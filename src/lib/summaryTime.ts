export function minuteAt(time: number, zone: string) {
  return parseTime(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(time),
  );
}
export function parseTime(value: string) {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}
export function clock(n: number) {
  return [Math.floor(n / 60), n % 60].map((v) => String(v).padStart(2, '0')).join(':');
}
export function summaryTime(isha: number, mode: string, minutes: number) {
  const requested = mode === 'offset' ? isha + minutes : minutes;
  const valid = Number.isInteger(minutes) && requested > isha && requested < 1440;
  return { valid, minute: valid ? requested : Math.min(isha + 30, 1439) };
}
