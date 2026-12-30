export function JsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'LexiCoil',
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'Web',
    description:
      'Adaptive exam preparation for Goethe B1 and Cambridge B1. Turn mistakes into personalized practice tests.',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'EUR',
    },
  };

  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
  );
}
