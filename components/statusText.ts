// Words for the connection banner and the full-page status screens (offline, server
// down, crash). They show before either app version has loaded, so they live here
// instead of in the v1 or v2 dictionaries. public/offline.html keeps its own copy.
import type { Language } from '../types';

const en = {
  app_name: 'Night Games',
  offline_title: "You're offline",
  offline_body: "Your device isn't connected to the internet. As soon as it is, we reconnect by ourselves.",
  offline_tip_1: 'Check that Wi-Fi or mobile data is on.',
  offline_tip_2: 'Turn airplane mode off.',
  offline_tip_3: 'Move closer to your router, or try another network.',
  server_title: "The game server isn't answering",
  server_body: "It may be restarting or under maintenance. We keep trying, and this page comes back by itself when the server does.",
  server_tip_1: 'Wait a minute: a restart usually takes a few seconds.',
  server_tip_2: 'If it lasts long, tell the game host or an admin.',
  safe: 'Your coins and your games are safe on the server.',
  try_again: 'Try again',
  retry_in: 'Trying again in {s} s',
  checking: 'Checking the connection…',
  waiting_network: 'Waiting for the internet to come back…',
  banner_offline: "You're offline. We'll reconnect when the internet is back.",
  banner_server: "Can't reach the game server.",
  banner_back: "You're back online.",
  crash_title: 'Something went wrong',
  crash_body: 'This screen ran into an unexpected problem. Reloading the page usually fixes it.',
  crash_inline: "This part of the page couldn't be shown.",
  update_title: 'Part of the app could not load',
  update_body: 'The app may have been updated, or the connection dropped while it was loading. Reload to get the latest version.',
  reload: 'Reload',
  go_home: 'Back to the start',
  details: 'Technical details',
} as const;

export type StatusTextKey = keyof typeof en;

const am: Record<StatusTextKey, string> = {
  app_name: 'ናይት ጌምስ',
  offline_title: 'ከኢንተርኔት ጋር አልተገናኙም',
  offline_body: 'መሣሪያዎ ከኢንተርኔት ጋር አልተገናኘም። ግንኙነቱ እንደተመለሰ በራሳችን እንገናኛለን።',
  offline_tip_1: 'ዋይፋይ ወይም የሞባይል ዳታ መብራቱን ያረጋግጡ።',
  offline_tip_2: 'የአውሮፕላን ሁነታን ያጥፉ።',
  offline_tip_3: 'ወደ ራውተሩ ይጠጉ፣ ወይም ሌላ ኔትወርክ ይሞክሩ።',
  server_title: 'የጨዋታው አገልጋይ ምላሽ እየሰጠ አይደለም',
  server_body: 'አገልጋዩ እንደገና እየጀመረ ወይም በጥገና ላይ ሊሆን ይችላል። መሞከራችንን እንቀጥላለን፤ አገልጋዩ ሲመለስ ይህ ገጽ በራሱ ይከፈታል።',
  server_tip_1: 'ትንሽ ይጠብቁ፤ እንደገና መጀመር ብዙውን ጊዜ ጥቂት ሰከንዶች ብቻ ይወስዳል።',
  server_tip_2: 'ረዘም ካለ ለጨዋታው አስተናጋጅ ወይም ለአስተዳዳሪ ያሳውቁ።',
  safe: 'ሳንቲሞችዎና ጨዋታዎችዎ በአገልጋዩ ላይ በደህና ተቀምጠዋል።',
  try_again: 'እንደገና ይሞክሩ',
  retry_in: 'በ{s} ሰከንድ ውስጥ እንደገና እንሞክራለን',
  checking: 'ግንኙነቱን በማረጋገጥ ላይ…',
  waiting_network: 'ኢንተርኔት እስኪመለስ በመጠበቅ ላይ…',
  banner_offline: 'ከኢንተርኔት ጋር አልተገናኙም። ሲመለስ እንገናኛለን።',
  banner_server: 'የጨዋታውን አገልጋይ ማግኘት አልተቻለም።',
  banner_back: 'እንደገና ተገናኝተዋል።',
  crash_title: 'የሆነ ችግር ተፈጥሯል',
  crash_body: 'ይህ ገጽ ያልተጠበቀ ችግር አጋጥሞታል። ገጹን እንደገና መጫን ብዙውን ጊዜ ችግሩን ይፈታል።',
  crash_inline: 'ይህን የገጹን ክፍል ማሳየት አልተቻለም።',
  update_title: 'የመተግበሪያው ክፍል ሊጫን አልቻለም',
  update_body: 'መተግበሪያው ተዘምኖ ሊሆን ይችላል፣ ወይም በመጫን ላይ እያለ ግንኙነቱ ተቋርጦ ሊሆን ይችላል። አዲሱን ስሪት ለማግኘት ገጹን እንደገና ይጫኑ።',
  reload: 'እንደገና ጫን',
  go_home: 'ወደ መጀመሪያው ተመለስ',
  details: 'ቴክኒካዊ ዝርዝሮች',
};

export function statusText(language: Language, key: StatusTextKey, vars?: Record<string, string | number>): string {
  let text: string = (language === 'am' ? am : en)[key];
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, String(value));
  return text;
}
