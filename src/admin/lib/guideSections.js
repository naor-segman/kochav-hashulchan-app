/* מדריך (spec night2 §2.8): the sections, in the order the owner will need
   them. `id` is the anchor in the screen's "בעמוד הזה" list; the screen test
   reads the titles from here. A plain module, so the .jsx exports only its
   component (Fast Refresh). */
export const GUIDE_SECTIONS = [
  { id: "first", title: "הכניסה הראשונה (5 צעדים)" },
  { id: "morning", title: "כל בוקר, דקה" },
  { id: "support", title: "איך מטפלים בפנייה" },
  { id: "delete", title: "לקוח ביקש למחוק את החשבון" },
  { id: "block", title: "לחסום לקוח" },
  { id: "notice", title: "להציג הודעה לכל הלקוחות / עבודות תחזוקה" },
  { id: "lost", title: "איבדתי את הטלפון עם הקוד" },
  { id: "modes", title: "מה בשליטתכם ומה לצפייה" },
  { id: "missing", title: "מה עוד לא בנוי" },
];
