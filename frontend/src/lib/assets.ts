const root = '/assets/';

export const assets = {
  food: {
    hero: root + '694b7fc406a806a14cb79a1c_story-img-01.webp',
    platter: root + '6947942a1a263793bb6186cc_dishes-img-03.webp',
    bowl: root + '6947942aacfecd7e6cb7c287_ace285d709cd2966c5dddab2e9154d11_dishes-img-01.webp',
    reservation: root + '694d04164e37760c9bfdbec8_reservation-img.webp',
    greens: root + '5fa5bc60261180147507d305_style_guide_2-p-130x130q80.jpeg',
    table: root + '5f948df1a70b6653f0e761f2_about_story_1-p-130x130q80.jpeg',
  },
  illustrations: {
    chef: root + '661e153fa96e7e9615cba68e_chef8 1-p-130x130q80.png',
    cutout: root + '661cb13290b33a3378d08bc0_image-p-800.png',
  },
  icons: {
    search: root + '66225332585d68a51c4767c8_search.svg',
    mail: root + '6b2e1acdc09b1f78306e7c2d_Mail.svg',
  },
} as const;
