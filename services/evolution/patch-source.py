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
      sendFull: (id: string) => this.client.sendPeerDataOperationMessage({
        peerDataOperationRequestType: proto.Message.PeerDataOperationRequestType.FULL_HISTORY_SYNC_ON_DEMAND,
        fullHistorySyncOnDemandRequest: {requestMetadata:{requestId:id},historySyncConfig:{fullSyncDaysLimit:1,recentSyncDaysLimit:1,fullSyncSizeMbLimit:20,storageQuotaMb:20,onDemandReady:true,completeOnDemandReady:true}}
      }),
      anchors: async () => {
        const rows = await this.prismaRepository.message.findMany({where:{instanceId:this.instanceId,messageTimestamp:{gte:Math.floor(Date.now()/1000)-9*3600}},orderBy:{messageTimestamp:'desc'},take:3000,select:{key:true,messageTimestamp:true}});
        const seen = new Set<string>();
        return rows.filter((r:any)=>{const k=r.key;if(!k?.id||!/^\\d+@(s\\.whatsapp\\.net|lid)$/.test(k.remoteJid||'')||seen.has(k.remoteJid))return false;seen.add(k.remoteJid);return true;});
      },
      sendChat: (r:any) => this.client.fetchMessageHistory(100,r.key,ContactHistory.timestampMs(r.messageTimestamp))
    });
    return this.contactHistoryCoordinator;
  }
  public async restoreContactHistory(statusOnly = false) {
    if(statusOnly)return this.contactHistory().status();
    if(this.connectionStatus.state!=='open')throw new Error('WhatsApp disconnected');
    return this.contactHistory().start();
  }
  public async profilePicture(number: string) {''')
# Delay until the socket's initial reconnect processing has settled.
change(service,"    if (connection === 'open') {", "    if (connection === 'open') {\n      setTimeout(() => this.restoreContactHistory().catch(() => this.logger.warn('CONTACT history request failed')), 12000);")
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
print('CONTACT history extension patched successfully')

# Stable IDs plus a fresh key lookup avoid duplicate history on repeated requests.
change(service,"          messagesRaw.push(this.prepareMessage(m));", "          messagesRepository.add(m.key.id);\n          messagesRaw.push({...this.prepareMessage(m),id:ContactHistory.messageId(this.instanceId,m.key)});")
change(service,"          chatwootImport.getRepositoryMessagesCache(instance) ??", "          ")
change(service,"          const messageRaw = this.prepareMessage(received);", "          if (received.key?.id && await this.prismaRepository.message.findFirst({where:{instanceId:this.instanceId,key:{path:['id'],equals:received.key.id}},select:{id:true}})) continue;\n          const messageRaw = this.prepareMessage(received);")

change(service,"    if (connection === 'close') {", "    if (connection === 'close') {\n      this.contactHistoryCoordinator = null;")
