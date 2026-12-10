from pathlib import Path
import shutil
root=Path('/src') if Path('/src/src').exists() else Path('/tmp/contact-evolution-source')
patch=Path(__file__).parent
shutil.copyfile(patch/'contact-history.cjs',root/'src/utils/contact-history.cjs')
def change(file,before,after):
 p=root/file;s=p.read_text();assert s.count(before)==1,(file,before[:100],s.count(before));p.write_text(s.replace(before,after))
service='src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts'
change(service,"import { getCollectionsDto }", "import { ContactHistory } from '@utils/contact-history.cjs';\nimport { getCollectionsDto }")
# Use the existing service's connected socket and repository; no credentials in this extension.
change(service,'  public async profilePicture(number: string) {','''  private contactHistoryCoordinator: any;
  private contactHistory() {
    if (!this.contactHistoryCoordinator) this.contactHistoryCoordinator = new ContactHistory({
      sendFull: (id: string, days = 1) => this.client.sendPeerDataOperationMessage({
        peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.FULL_HISTORY_SYNC_ON_DEMAND,
        fullHistorySyncOnDemandRequest: {requestMetadata:{requestId:id},historySyncConfig:{fullSyncDaysLimit:days,recentSyncDaysLimit:days,fullSyncSizeMbLimit:20,storageQuotaMb:20,onDemandReady:true,completeOnDemandReady:true}}
      }),
      anchors: async (start: number) => {
        const rows = await this.prismaRepository.message.findMany({where:{instanceId:this.instanceId,messageTimestamp:{gte:Math.floor(start/1000)}},orderBy:{messageTimestamp:'desc'},take:3000,select:{key:true,messageTimestamp:true}});
        const seen = new Set<string>();
        return rows.filter((r:any)=>{const k=r.key;if(!k?.id||!/^\\d+@(s\\.whatsapp\\.net|lid)$/.test(k.remoteJid||'')||seen.has(k.remoteJid))return false;seen.add(k.remoteJid);return true;});
      },
      sendChat: (r:any) => this.client.fetchMessageHistory(100,r.key,ContactHistory.timestampMs(r.messageTimestamp))
    });
    return this.contactHistoryCoordinator;
  }
  // Presence: a heartbeat each minute while open; on open the database says since when the number was offline.
  private contactPresenceTimer: any = null;
  private contactPresenceGen = 0;
  private contactPresenceStop() { this.contactPresenceGen++; clearInterval(this.contactPresenceTimer); this.contactPresenceTimer = null; }
  private contactPresenceStart() {
    this.contactPresenceStop();
    const gen = this.contactPresenceGen, id = this.instanceId, db: any = this.prismaRepository;
    db.$queryRawUnsafe('select contact_guardian.number_online($1) as since', id)
      .then((rows: any) => { const since = rows?.[0]?.since; if (since && gen === this.contactPresenceGen) this.contactHistory().setSince(new Date(since).getTime()); })
      .catch(() => this.logger.warn('CONTACT presence unavailable'))
      .finally(() => {
        if (gen !== this.contactPresenceGen) return;
        this.contactPresenceTimer = setInterval(() => db.$queryRawUnsafe('select contact_guardian.number_heartbeat($1)', id).catch(() => {}), 60000);
        this.contactPresenceTimer.unref?.();
      });
  }
  public async restoreContactHistory(statusOnly = false) {
    if(statusOnly)return this.contactHistory().status();
    if(this.connectionStatus.state!=='open')throw new Error('WhatsApp disconnected');
    return this.contactHistory().start();
  }
  public async profilePicture(number: string) {''')
# Delay until the socket's initial reconnect processing has settled.
change(service,"    if (connection === 'open') {", "    if (connection === 'open') {\n      this.contactPresenceStart();\n      setTimeout(() => this.restoreContactHistory().catch(() => this.logger.warn('CONTACT history request failed')), 12000);")
# Trim history before database, webhook and import processing, on every received batch.
change(service,"        if (syncType === proto.HistorySync.HistorySyncType.ON_DEMAND) {\n          console.log('received on-demand history sync, messages=', messages);\n        }", "        messages = this.contactHistory().filter(messages);\n        const historyJids = new Set(messages.map(m=>m.key.remoteJid));\n        chats = chats.filter(c=>historyJids.has(c.id));\n        contacts = contacts.filter(c=>historyJids.has(c.id));")
change(service,"          await this.prismaRepository.message.createMany({ data: messagesRaw, skipDuplicates: true });", "          const saved = await this.prismaRepository.message.createMany({ data: messagesRaw, skipDuplicates: true });\n          this.contactHistory().observe(messagesRaw.length, saved.count, isLatest, progress);")
change('src/api/controllers/chat.controller.ts','  public async whatsappNumber(','''  public async restoreContactHistory({ instanceName }: InstanceDto, statusOnly = false) {
    return await (this.waMonitor.waInstances[instanceName] as any).restoreContactHistory(statusOnly);
  }
  public async whatsappNumber(''')
change('src/api/routes/chat.router.ts',"      .post(this.routerPath('whatsappNumbers'),", """      .post(this.routerPath('restoreHistory'), ...guards, async (req, res) => {
        const response = await chatController.restoreContactHistory({instanceName:req.params.instanceName},req.body?.statusOnly===true);
        return res.status(HttpStatus.OK).json(response);
      })
      .post(this.routerPath('whatsappNumbers'),""")
# History sync: conversations by LID (@lid) arrive without the phone. Fill key.remoteJidAlt like live messages
# (from the history contacts or Baileys' LID map) and never use the LID digits as the contact name.
change(service,"        const contactsMap = new Map();\n", """        const contactsMap = new Map();
        const contactLidPn = new Map();
        for (const c of contacts as any[]) {
          const lid = c?.lid || (String(c?.id || '').endsWith('@lid') ? c.id : null);
          const pn = c?.phoneNumber || (String(c?.id || '').endsWith('@s.whatsapp.net') ? c.id : null);
          if (lid && pn) contactLidPn.set(lid, String(pn).replace(/:\\d+@/, '@'));
        }
""")
change(service,"          if (!m.pushName && !m.key.fromMe) {", """          if (String(m.key.remoteJid || '').endsWith('@lid') && !(m.key as any).remoteJidAlt) {
            let pn: any = contactLidPn.get(m.key.remoteJid);
            if (!pn) {
              try { pn = await this.client?.signalRepository?.lidMapping?.getPNForLID(m.key.remoteJid); } catch { pn = null; }
            }
            if (pn && /^\\d+(:\\d+)?@s\\.whatsapp\\.net$/.test(String(pn))) (m.key as any).remoteJidAlt = String(pn).replace(/:\\d+@/, '@');
          }
          if (!m.pushName && !m.key.fromMe) {""")
change(service,"            } else if (participantJid) {", """            } else if ((m.key as any).remoteJidAlt && contactsMap.has((m.key as any).remoteJidAlt)) {
              m.pushName = contactsMap.get((m.key as any).remoteJidAlt).name;
            } else if (participantJid && !participantJid.endsWith('@lid')) {""")
print('CONTACT history extension patched successfully')

# Stable IDs plus a fresh key lookup avoid duplicate history on repeated requests.
change(service,"          messagesRaw.push(this.prepareMessage(m));", "          messagesRepository.add(m.key.id);\n          messagesRaw.push({...this.prepareMessage(m),id:ContactHistory.messageId(this.instanceId,m.key)});")
change(service,"          chatwootImport.getRepositoryMessagesCache(instance) ??", "          ")
change(service,"          const messageRaw = this.prepareMessage(received);", "          if (received.key?.id && await this.prismaRepository.message.findFirst({where:{instanceId:this.instanceId,key:{path:['id'],equals:received.key.id}},select:{id:true}})) continue;\n          const messageRaw = this.prepareMessage(received);")

change(service,"    if (connection === 'close') {", "    if (connection === 'close') {\n      this.contactHistoryCoordinator = null;\n      this.contactPresenceStop();")
