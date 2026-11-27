# המשחק המשפחתי

אתר React + Vite בעברית, עם Supabase כמסד נתונים ואחסון קבצים. מיועד לפריסה ב-Render מתוך GitHub.

## 1. העלאה ל-GitHub
העלו את כל התיקייה והקבצים למאגר GitHub. שמרו על מבנה התיקיות.

## 2. הכנת Supabase
ב-Supabase:
1. פתחו את הפרויקט הקיים.
2. Authentication → Providers / Sign In: הפעילו **Anonymous Sign-Ins**.
3. SQL Editor: לפני הרצת `supabase/schema.sql`, בדקו אם כבר קיימות טבלאות בשם `players`, `challenges`, `submissions`, `votes`. אם קיימות, אל תריצו את הקובץ שוב בלי לבדוק התאמה וגיבוי.
4. בפרויקט נקי בלבד, הריצו `supabase/schema.sql`.
5. אפשר להריץ את `supabase/seed-challenges.sql` כדי להוסיף 40 אתגרים לדוגמה.

### הגדרת מנהל
לאחר שהמנהל נכנס פעם ראשונה ובוחר את הכינוי יהונתן, יש למצוא את ה-UUID שלו בטבלת `players` ב-Supabase Table Editor, ואז להריץ:
```sql
update public.players set is_admin = true where id = 'PASTE-PLAYER-UUID-HERE';
```
אין לפרסם את ה-UUID או מפתחות הפרויקט.

## 3. הגדרות Render
1. Render → New → **Static Site**.
2. חברו את מאגר GitHub.
3. Root Directory: להשאיר ריק.
4. Build Command: `npm install && npm run build`
5. Publish Directory: `dist`
6. Environment Variables:
   - `VITE_SUPABASE_URL` = Project URL מתוך Supabase → Project Settings → API
   - `VITE_SUPABASE_ANON_KEY` = publishable/anon key מתוך Supabase → Project Settings → API
7. לחצו Create Static Site.

אין להכניס `service_role` key ל-Render או לקוד הדפדפן.

## חשוב לדעת
- זהו אתר סטטי; Render מארח את הממשק, ו-Supabase מנהל את המשתמשים, הנתונים והקבצים.
- Anonymous Sign-In אינו אימות זהות חזק. מי שמנקה נתוני דפדפן או משתמש במכשיר אחר עלול להופיע כמשתמש חדש. לא להשתמש בזה למידע רגיש.
- האתר כולל ממשק בסיסי לאתגרים, הגשות, הצבעה, ניקוד והיסטוריה. תזמון אתגרים אוטומטי חוזר בימי א׳/ג׳/ה׳ דורש בהמשך Scheduled Function/cron בצד Supabase; כרגע מנהל מוסיף אתגרים ידנית.
- קובץ SQL זה מיועד לפרויקט נקי. מאחר שכבר נוצרו אצלכם חלק מהטבלאות, אל תריצו אותו כרגע לפני שנבדוק את המבנה הקיים.
