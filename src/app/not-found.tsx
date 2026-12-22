import React from 'react';
import AccessRestrictedScreen from '@/components/navigation/AccessRestrictedScreen';

export default function GlobalNotFound() {
  return (
    <div style={{ padding: '24px', maxWidth: '720px', margin: '0 auto' }}>
      <AccessRestrictedScreen
        title="RECORD OR PAGE NOT FOUND"
        message="The requested page or record could not be found or is outside your active project scope."
        variant="dark"
        fallbackHref="/"
        fallbackLabel="Main ERP"
      />
    </div>
  );
}
