from pathlib import Path
import shutil
# Runs after patch-source.py. Conversations by LID that reached the database without the phone get
# key.remoteJidAlt filled in as soon as WhatsApp tells us the number (history mappings or Baileys' LID map).
root=Path('/src') if Path('/src/src').exists() else Path('/tmp/contact-evolution-source')
patch=Path(__file__).parent
shutil.copyfile(patch/'contact-lid-phone.cjs',root/'src/utils/contact-lid-phone.cjs')
def change(file,before,after):
 p=root/file;s=p.read_text();assert s.count(before)==1,(file,before[:100],s.count(before));p.write_text(s.replace(before,after))
service='src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts'
change(service,"import { ContactHistory } from '@utils/contact-history.cjs';","import { ContactHistory } from '@utils/contact-history.cjs';\nimport { LidPhone as ContactLidPhone, collectPairs as contactLidPairs } from '@utils/contact-lid-phone.cjs';")
change(service,'  public async profilePicture(number: string) {','''  private contactLidPhoneFill: any;
  private contactLidPhoneTimer: any;
  private contactLidPhone() {
    if (!this.contactLidPhoneFill) {
      const db: any = this.prismaRepository;
      this.contactLidPhoneFill = new ContactLidPhone({
        instanceId: this.instanceId,
        select: (sql: string, ...args: any[]) => db.$queryRawUnsafe(sql, ...args),
        execute: (sql: string, ...args: any[]) => db.$executeRawUnsafe(sql, ...args),
        resolve: (lid: string) => this.client?.signalRepository?.lidMapping?.getPNForLID(lid),
        store: (pairs: any[]) => this.client?.signalRepository?.lidMapping?.storeLIDPNMappings(pairs),
        log: (line: string) => this.logger.info(line),
      });
    }
    return this.contactLidPhoneFill;
  }
  public async profilePicture(number: string) {''')
# Before the 9h trim: the mappings of the whole batch, also for conversations older than the window.
change(service,"        messages = this.contactHistory().filter(messages);\n","""        const contactLidBatch = contactLidPairs(contacts as any[]);
        this.contactLidPhone().apply(contactLidBatch).then(() => this.contactLidPhone().scan())
          .catch((e: any) => this.logger.warn('CONTACT lid phone fill failed: ' + e?.message));
        messages = this.contactHistory().filter(messages);
""")
change(service,"      setTimeout(() => this.restoreContactHistory().catch(() => this.logger.warn('CONTACT history request failed')), 12000);","""      setTimeout(() => this.restoreContactHistory().catch(() => this.logger.warn('CONTACT history request failed')), 12000);
      setTimeout(() => this.contactLidPhone().scan({ force: true }).catch((e: any) => this.logger.warn('CONTACT lid phone scan failed: ' + e?.message)), 20000);
      // The phone of a LID often arrives later (lid-mapping.update); before, the scan only ran at connect/history.
      const contactLidClient: any = this.client;
      if (contactLidClient?.ev && !contactLidClient.contactLidListener) {
        contactLidClient.contactLidListener = true;
        contactLidClient.ev.on('lid-mapping.update', (u: any) => this.contactLidPhone().applyMappingUpdate(u)
          .catch((e: any) => this.logger.warn('CONTACT lid mapping fill failed: ' + e?.message)));
      }
      if (this.contactLidPhoneTimer) clearInterval(this.contactLidPhoneTimer);
      this.contactLidPhoneTimer = setInterval(() => this.contactLidPhone().scan()
        .catch((e: any) => this.logger.warn('CONTACT lid phone scan failed: ' + e?.message)), 5 * 60000);""")
change(service,"          const messageRaw = this.prepareMessage(received);","""          if (String(received.key?.remoteJid || '').endsWith('@lid') && (received.key as any)?.remoteJidAlt) {
            this.contactLidPhone().applyLive(received.key.remoteJid, (received.key as any).remoteJidAlt).catch(() => {});
          }
          const messageRaw = this.prepareMessage(received);""")
# Baileys 7.0.0-rc.9 drops HistorySync.phoneNumberToLidMappings; newer Baileys reads it. Expose it as contacts.
history=root/'node_modules/baileys/lib/Utils/history.js'
s=history.read_text()
before="""    return {
        chats,
        contacts,
        messages,"""
assert s.count(before)==1,('baileys history',s.count(before))
history.write_text(s.replace(before,"""    for (const m of item.phoneNumberToLidMappings || []) {
        if (m?.lidJid && m?.pnJid) contacts.push({ id: m.lidJid, lid: m.lidJid, phoneNumber: m.pnJid });
    }
"""+before))
print('CONTACT lid phone patched')
