const native = {
  fetch,
  update: async (): Promise<void> => {},
  checkForUpdate: async (): Promise<boolean> => false,
};

export default native;
