import { useNavigate } from 'react-router-dom';
import { Badge, PageHeading } from '../../components/ui/Elements';
import FinanceChatPanel from './FinanceChatPanel';
import { useFinanceChat } from './useFinanceChat';
import '../../styles/chat.css';

function AIChat() {
  const navigate = useNavigate();
  const chat = useFinanceChat({ onUnauthorized: () => navigate('/login') });

  return (
    <div className="chat-page-wrapper">
      <PageHeading title="MoneyMind Copilot" subtitle="Ask about your financial records and check the supporting figures and sources.">
        <Badge tone="intelligence">Read-only assistant</Badge>
      </PageHeading>
      <div className="chat-page-shell">
        <FinanceChatPanel
          {...chat}
          onSendMessage={chat.sendMessage}
          onClear={chat.clearConversation}
          onCancel={chat.cancelRequest}
          subtitle="Answers may be limited when records are incomplete."
          title="Conversation"
          variant="page"
        />
      </div>
    </div>
  );
}

export default AIChat;
