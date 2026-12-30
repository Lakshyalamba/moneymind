import { useState } from 'react';
import { HiSparkles } from 'react-icons/hi';
import FinanceChatPanel from './FinanceChatPanel';
import { useFinanceChat } from './useFinanceChat';
import '../../styles/floatingWidget.css';

function AIFloatingWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const chat = useFinanceChat({
    onUnauthorized: () => window.location.replace('/login')
  });

  return (
    <>
      <button
        aria-label="MoneyMind Copilot"
        className={`floating-chat-button ${isOpen ? 'open' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        type="button"
      >
        <HiSparkles size={24} />
      </button>

      {isOpen && (
        <div className="floating-chat-modal">
          <FinanceChatPanel
            {...chat}
            onClose={() => {
              chat.cancelRequest();
              setIsOpen(false);
            }}
            onSendMessage={chat.sendMessage}
            onCancel={chat.cancelRequest}
            onClear={chat.clearConversation}
            subtitle="Ask about your financial records"
            title="MoneyMind Copilot"
            variant="floating"
          />
        </div>
      )}
    </>
  );
}

export default AIFloatingWidget;
