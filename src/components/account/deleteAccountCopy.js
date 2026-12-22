/* The words of "מחיקת החשבון" (195.7b) — a plain module so the component file
   exports only its component (Fast Refresh). */
export const DELETE_WORD = "מחיקה";

export function deleteAccountMessage(email) {
  return [
    `למחוק את החשבון ${email ?? ""}?`,
    "יימחקו: החשבון, כל האירועים שבו (גם אלה שבאירועים שנמחקו), רשימות האורחים, אישורי ההגעה, המתנות, התמונות והקבצים.",
    "רכישות נשמרות בלי פרטים מזהים, כפי שהחוק מחייב.",
    "לא ניתן לבטל — וגם אנחנו לא נוכל לשחזר.",
  ].join("\n");
}
