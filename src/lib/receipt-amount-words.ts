const englishSmall = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const englishTens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const arabicSmall = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const arabicTens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const arabicHundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

function underThousand(n: number, ar: boolean): string {
  if (n >= 100) {
    const h = Math.floor(n / 100);
    const lead = ar ? arabicHundreds[h] : englishSmall[h] + ' hundred';
    return n % 100 ? lead + (ar ? ' و' : ' ') + underThousand(n % 100, ar) : lead;
  }
  if (n < 20) return (ar ? arabicSmall : englishSmall)[n];
  const tens = (ar ? arabicTens : englishTens)[Math.floor(n / 10)];
  const units = n % 10;
  return units === 0 ? tens : ar ? arabicSmall[units] + ' و' + tens : tens + '-' + englishSmall[units];
}

function integerWords(n: number, ar: boolean): string {
  if (n < 1000) return underThousand(n, ar);
  const scale = n >= 1_000_000 ? 1_000_000 : 1000;
  const count = Math.floor(n / scale);
  let lead: string;
  if (!ar) {
    lead = underThousand(count, false) + (scale === 1000 ? ' thousand' : ' million');
  } else {
    const [one, two, many] = scale === 1000 ? ['ألف', 'ألفان', 'آلاف'] : ['مليون', 'مليونان', 'ملايين'];
    lead = count === 1 ? one : count === 2 ? two : underThousand(count, true) + ' ' + (count >= 3 && count <= 10 ? many : one);
  }
  return n % scale ? lead + (ar ? ' و' : ' ') + integerWords(n % scale, ar) : lead;
}

/** Format the same three-decimal string printed in the numeric amount field. */
export function receiptAmountInWords(fixedAmount: string, ar: boolean): string {
  const parts = /^(\d{1,9})\.(\d{3})$/.exec(fixedAmount);
  if (!parts) return '—';
  const dinars = integerWords(Number(parts[1]), ar);
  const fils = integerWords(Number(parts[2]), ar);
  return ar ? `دينار بحريني: ${dinars}، فلس: ${fils}` : `Bahraini dinars: ${dinars}; fils: ${fils}`;
}
