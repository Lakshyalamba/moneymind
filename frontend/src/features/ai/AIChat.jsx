import { useNavigate } from 'react-router-dom';
import { BiBot } from 'react-icons/bi';
import FinanceChatPanel from './FinanceChatPanel';
import { useFinanceChat } from './useFinanceChat';
import '../../styles/chat.css';

function AIChat() {
  const navigate = useNavigate();
  const chat = useFinanceChat({ onUnauthorized: () => navigate('/login') });

  return (
    <div className="chat-page-wrapper">
      <div className="chat-page-header">
        <div className="chat-page-header-icon"><BiBot aria-hidden="true" /></div>
        <div className="chat-page-header-text">
          <h1>MoneyMind Copilot</h1>
          <p>Answers and evidence from your financial records.</p>
        </div>
      </div>
      <div className="chat-page-shell">
        <FinanceChatPanel
          {...chat}
          onSendMessage={chat.sendMessage}
          onClear={chat.clearConversation}
          onCancel={chat.cancelRequest}
          subtitle="Ask a question about your records"
          title="Conversation"
          variant="page"
        />
      </div>
    </div>
  );
}

export default AIChat;
