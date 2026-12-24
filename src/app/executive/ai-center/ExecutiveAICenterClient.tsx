'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { processExecutiveQuery } from '@/app/actions/aiQueryActions';

export default function ExecutiveAICenterClient() {
  const [query, setQuery] = useState('');
  const [messages, setMessages] = useState([
    { role: 'assistant', content: 'Good day, Executive. I am your AI Intelligence Assistant. I have access to all validated project progress, billing histories, CCTV logs, and subcontractor data. What would you like to know today?' }
  ]);
  const [isTyping, setIsTyping] = useState(false);

  const handleSend = async () => {
    if (!query.trim()) return;

    const userMessage = { role: 'user', content: query };
    setMessages(prev => [...prev, userMessage]);
    setQuery('');
    setIsTyping(true);

    try {
      const response = await processExecutiveQuery(query);
      setMessages(prev => [...prev, { role: 'assistant', content: response }]);
    } catch (error) {
      setMessages(prev => [...prev, { role: 'assistant', content: 'An error occurred while querying the database. Ensure you have the required access permissions.' }]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 200px)', gap: '16px' }}>
      <div>
        <h1 className="erp-page-title" style={{ margin: 0 }}>AI Intelligence Center</h1>
        <p className="erp-page-subtitle" style={{ margin: '4px 0 0' }}>
          Query authorized project BOQs, progress billings, procurement benchmarks, and validation records in natural language.
        </p>
      </div>

      <div className="erp-card" style={{ flex: 1, padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: '460px' }}>
        <div style={{ flex: 1, padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {messages.map((msg, idx) => (
            <div key={idx} style={{ display: 'flex', gap: '12px', flexDirection: msg.role === 'user' ? 'row-reverse' : 'row' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  backgroundColor: msg.role === 'user' ? '#334155' : 'var(--accent-color)',
                  color: msg.role === 'user' ? '#f8fafc' : '#020617',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  flexShrink: 0,
                }}
              >
                {msg.role === 'user' ? 'EX' : 'AI'}
              </div>
              <div
                style={{
                  maxWidth: '78%',
                  backgroundColor: msg.role === 'user' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(255, 255, 255, 0.04)',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  border: msg.role === 'user' ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid var(--glass-border)',
                  color: 'var(--text-primary)',
                  lineHeight: 1.6,
                  fontSize: '0.9rem',
                }}
              >
                {msg.content.split('**').map((text, i) => (i % 2 === 1 ? <strong key={i}>{text}</strong> : text))}
                {msg.role === 'assistant' && idx > 0 && (
                  <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--glass-border)', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <Link href="/reports" className="erp-btn erp-btn-secondary erp-btn-xs">
                      Open Reports Center
                    </Link>
                    <Link href="/executive/validation" className="erp-btn erp-btn-ghost erp-btn-xs">
                      View Validation Details
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ))}
          {isTyping && (
            <div style={{ display: 'flex', gap: '12px' }}>
              <div style={{ width: '36px', height: '36px', borderRadius: '50%', backgroundColor: 'var(--accent-color)', color: '#020617', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.78rem' }}>
                AI
              </div>
              <div style={{ backgroundColor: 'rgba(255,255,255,0.04)', padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--glass-border)', color: 'var(--accent-color)', fontStyle: 'italic', fontSize: '0.88rem' }}>
                Querying authorized ERP records...
              </div>
            </div>
          )}
        </div>

        <div style={{ padding: '16px', borderTop: '1px solid var(--glass-border)', backgroundColor: 'rgba(2, 6, 23, 0.45)' }}>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="e.g., Which projects have unbilled accomplishments or open procurement commitments?"
              className="erp-input"
              style={{ flex: '1 1 280px' }}
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={!query.trim() || isTyping}
              className="erp-btn erp-btn-primary"
            >
              Ask AI
            </button>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: 700, letterSpacing: '0.04em' }}>SUGGESTED:</span>
            {[
              'Show delayed projects',
              'Subcontractor billing exposure',
              'Summarize net collectible receivables',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => setQuery(prompt)}
                className="erp-btn erp-btn-ghost erp-btn-xs"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
