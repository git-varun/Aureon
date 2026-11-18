import {openPdf, extractText, extractTables} from "./pdfTable";
import {ImportParseError} from "./errors";
import {parseDate} from "./csvImport";
import {createHash} from "node:crypto";

const DATE = /\b(\d{2}[-/]\d{2}[-/]\d{4})\b/;
const number = (text:string) => {
  const value = text.replace(/,/g, "").trim();
  return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
};
const dateIn = (text:string) => {
  const match = text.match(DATE);
  return match ? parseDate(match[1].replaceAll("/", "-")) : null;
};
export interface EpfHolding {
  symbol:string; name:string; uan:string; member_id:string; member_name:string;
  establishment_name:string|null; quantity:1.0; current_value:number; as_of_date:Date|null;
}
export interface EpfTransfer {source_symbol:string;destination_symbol:string;date:Date;amount:number;interest_only:boolean}
export interface EpfTxn {
  symbol:string; type:"BUY"|"SELL"; event_type?:"contribution"|"transfer"|"withdrawal"; amount:number; date:Date; description:string; broker_reference:string;
}
export interface EpfSummary {
  uan:string; member_id:string; member_name:string; establishment_name:string|null;
  financial_year:string|null; zero_transaction_year:boolean; transactions_parsed:number;
  closing_balance:number; employee_balance:number; employer_balance:number; pension_balance:number;
  page2_cross_check_ok:boolean|null; reconciliation:{status:string;expected:number|null;observed:number}; rows_reconciliation:{status:string;expected:number|null;observed:number}; warnings:string[];
}
export interface EpfPage {text:string; tables:string[][][]}

/** Parse extracted EPFO rows, including cells that combine wage month and
 * posting date. Taxable-data summaries are not a second transaction ledger. */
export function parseEpfPages(pages:EpfPage[]):{holdings:EpfHolding[]; transactions:EpfTxn[]; transfers:EpfTransfer[]; source_pages:string[]; summary:EpfSummary} {
  const text = pages.map(page=>page.text).join("\n");
  const uan = text.match(/\bUAN\s*[:|]?\s*(\d+)/i)?.[1];
  const member = text.match(/Member\s+ID\/Name\s*[:|]?\s*(\S+)\s*\/\s*([^\n]+)/i);
  const establishment = text.match(/Establishment\s+ID\/Name\s*[:|]?\s*(\S+)\s*\/\s*([^\n]+)/i);
  const financialYear = text.match(/Financial\s+Year\s*-\s*(\d{4}-\d{4})/i)?.[1] ?? null;
  if (!uan) throw new ImportParseError("Could not find UAN in EPF passbook");
  if (!member) throw new ImportParseError("Could not find Member ID in EPF passbook; a member account is required to prevent mixing employers.");
  const memberId = member[1], memberName = member[2].trim();
  const symbol = `EPF-${uan}-${memberId}`;
  const printedAt = dateIn(text.match(/Printed\s+On\s*[:|]?\s*([^\n]+)/i)?.[1] || "");
  const transactions:EpfTxn[] = [];
  const transfers:EpfTransfer[] = [];
  const totals:Record<string,number[]> = {};
  const warnings:string[] = [];
  let closing:{date:Date|null; employee:number; employer:number; pension:number}|null = null;
  let zeroYear = /no transactions available/i.test(text);
  for (const page of pages) {
    if (/Taxable\s+Data/i.test(page.text) && !/Closing Balance|Wage Month/i.test(page.text)) continue;
    for (const table of page.tables) for (const [index,row] of table.entries()) {
      const joined = row.join(" ").replace(/\s+/g," ").trim();
      const amounts = row.map(number).filter((n):n is number=>n !== null).slice(-3);
      if(amounts.length===3) {
        const label=/^OB Int/i.test(joined)?"opening":/^Total Contributions/i.test(joined)?"contributions":/^Total Transfer-Ins/i.test(joined)?"transfers":/^Total Withdrawals/i.test(joined)?"withdrawals":/^Int\. Updated/i.test(joined)?"interest":null;
        if(label)totals[label]=amounts;
      }
      if (/Closing Balance as on/i.test(joined) && amounts.length === 3) {
        closing = {date:dateIn(joined),employee:amounts[0],employer:amounts[1],pension:amounts[2]};
        continue;
      }
      if (/^(?:OB Int|Total |Interest details)|Closing Balance/i.test(joined)) continue;
      const date = dateIn(joined);
      const wageMonth = joined.match(/\b([A-Za-z]{3}-\d{4})\b/)?.[1];
      const direction = joined.match(/\b(CR|DR)\b/i)?.[1].toUpperCase();
      if (!date || !direction || amounts.length !== 3) continue;
      const [employee,employer,pension] = amounts;
      if (!employee && !employer && !pension) continue;
      const amount = Math.abs(employee + employer);
      let before=index-1,after=index+1;
      while(before>=0 && !(/\b(CR|DR)\b/.test(table[before].join(" ")) && dateIn(table[before].join(" "))))before--;
      while(after<table.length && !(/\b(CR|DR)\b/.test(table[after].join(" ")) && dateIn(table[after].join(" "))))after++;
      const leading=table.slice(before+1,index+1).map(r=>r.join(" ")).join(" ");
      const transferStart=leading.toUpperCase().lastIndexOf("TRANSFER IN");
      const context=transferStart<0?"":leading.slice(transferStart)+" "+table.slice(index+1,after).map(r=>r.join(" ")).join(" ");
      const sourceId=context.match(/TNMAS\d+/i)?.[0]?.toUpperCase() || null;
      if(sourceId && sourceId!==memberId && direction==="CR")transfers.push({source_symbol:`EPF-${uan}-${sourceId}`,destination_symbol:symbol,date,amount,interest_only:/INTEREST\s+AMOUNT\s+ONLY/i.test(context)});
      const description = `${sourceId?`Transfer from ${sourceId}${/INTEREST\s+AMOUNT\s+ONLY/i.test(context)?" (interest only)":""} · `:""}${wageMonth || date.toISOString().slice(0,10)} · ${direction} · Employee ${employee}; Employer ${employer}; EPS pension ${pension} (separate)`;
      const key = [memberId,wageMonth,date.toISOString().slice(0,10),direction,employee,employer,pension].join("|");
      transactions.push({symbol,event_type:sourceId?"transfer":direction==="DR"?"withdrawal":"contribution",type:direction === "DR" ? "SELL" : "BUY",amount,date,description,broker_reference:`epf:v2:${createHash("sha256").update(key).digest("hex")}`});
    }
  }
  if (!closing) throw new ImportParseError("Could not find Closing Balance in EPF passbook");
  if (!transactions.length && !zeroYear && /\b(?:CR|DR)\b/.test(text)) throw new ImportParseError("The passbook contains transactions but its rows could not be read. No data was imported.");
  zeroYear = zeroYear || transactions.length === 0;
  let observedAt = closing.date;
  if (printedAt && (!observedAt || observedAt > printedAt)) {
    observedAt = printedAt;
    warnings.push("The financial-year closing label is in the future; the printed statement date is used for this balance observation.");
  }
  warnings.push("EPS pension contributions are shown separately and excluded from the EPF account balance.");
  const balance = closing.employee + closing.employer;
  const required=["opening","contributions","transfers","withdrawals","interest"];
  const expected=required.every(key=>totals[key])?totals.opening[0]+totals.opening[1]+totals.contributions[0]+totals.contributions[1]+totals.transfers[0]+totals.transfers[1]-totals.withdrawals[0]-totals.withdrawals[1]+totals.interest[0]+totals.interest[1]:null;
  const reconciliation={status:expected==null?"unavailable":Math.abs(expected-balance)<=2?"matched":"mismatch",expected,observed:balance};
  if(reconciliation.status==="mismatch")throw new ImportParseError("EPF opening balance + contributions + transfers − withdrawals + interest does not reconcile to closing balance. No records imported.");
  const rowsExpected=totals.contributions && totals.transfers && totals.withdrawals?totals.contributions[0]+totals.contributions[1]+totals.transfers[0]+totals.transfers[1]-totals.withdrawals[0]-totals.withdrawals[1]:null;
  const rowsObserved=transactions.reduce((sum,t)=>sum+(t.type==="SELL"?-t.amount:t.amount),0);
  const rowsReconciliation={status:rowsExpected==null?"unavailable":Math.abs(rowsExpected-rowsObserved)<=2?"matched":"mismatch",expected:rowsExpected,observed:rowsObserved};
  if(rowsReconciliation.status==="mismatch")throw new ImportParseError("EPF detailed transaction rows do not match the declared contribution/transfer/withdrawal totals. No records imported.");
  return {
    transfers,source_pages:pages.map(page=>page.text),
    holdings:[{symbol,name:`EPF · ${establishment?.[2]?.trim() || 'Member account'} · ${memberId.slice(-4)}`,uan,member_id:memberId,member_name:memberName,establishment_name:establishment?.[2]?.trim() || null,quantity:1.0,current_value:balance,as_of_date:observedAt}],
    transactions,
    summary:{uan,member_id:memberId,member_name:memberName,establishment_name:establishment?.[2]?.trim() || null,financial_year:financialYear,zero_transaction_year:zeroYear,transactions_parsed:transactions.length,closing_balance:balance,employee_balance:closing.employee,employer_balance:closing.employer,pension_balance:closing.pension,page2_cross_check_ok:null,reconciliation,rows_reconciliation:rowsReconciliation,warnings},
  };
}

export async function parseEpfStatement(content:Buffer,password?:string) {
  const pdf = await openPdf(content,password);
  try {
  if (!pdf.numPages) throw new ImportParseError("Empty EPF passbook PDF");
  const pages:EpfPage[] = [];
  for (let n=1;n<=pdf.numPages;n++) {
    const page = await pdf.getPage(n);
    pages.push({text:await extractText(page),tables:await extractTables(page)});
  }
  return parseEpfPages(pages);
  } finally {await pdf.destroy();}
}
